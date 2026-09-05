package com.finance.finance.common.upload;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.zip.CRC32;

public record ImageUploadMetadata(int width, int height, int orientation) {
    private static final int MAX_EDGE = 12_000;
    private static final long MAX_PIXELS = 40_000_000;

    @FunctionalInterface
    interface Source {
        InputStream open() throws IOException;
    }

    public static ImageUploadMetadata inspectStored(Path path, String type) {
        try {
            return inspect(() -> Files.newInputStream(path), Files.size(path), type);
        } catch (IOException | IndexOutOfBoundsException e) {
            throw new IllegalArgumentException("Invalid or incomplete image data", e);
        }
    }

    static ImageUploadMetadata inspect(Source source, long length, String type) throws IOException {
        if ("image/webp".equals(type)) {
            try (var input = source.open()) {
                return webp(input, length);
            }
        }
        int width;
        int height;
        try (var input = source.open(); var image = new MemoryCacheImageInputStream(input)) {
            var readers = ImageIO.getImageReaders(image);
            if (!readers.hasNext()) throw invalid();
            ImageReader reader = readers.next();
            try {
                reader.setInput(image, true, true);
                width = reader.getWidth(0);
                height = reader.getHeight(0);
            } finally {
                reader.dispose();
            }
        }
        validateDimensions(width, height);
        try (var input = new DataInputStream(new BufferedInputStream(source.open()))) {
            return switch (type) {
                case "image/jpeg" -> new ImageUploadMetadata(width, height, jpeg(input, length));
                case "image/png" -> new ImageUploadMetadata(width, height, png(input, length));
                case "image/gif" -> gif(input);
                default -> throw invalid();
            };
        }
    }

    static void validateDimensions(int width, int height) {
        if (width < 1 || height < 1 || width > MAX_EDGE || height > MAX_EDGE
                || (long) width * height > MAX_PIXELS) {
            throw new IllegalArgumentException("Image exceeds allowed pixel dimensions");
        }
    }

    public int displayWidth() { return orientation >= 5 ? height : width; }
    public int displayHeight() { return orientation >= 5 ? width : height; }

    private static int jpeg(DataInputStream input, long total) throws IOException {
        input.skipNBytes(2);
        long position = 2;
        int orientation = 1;
        while (position + 4 < total) {
            if (input.readUnsignedByte() != 0xff) throw invalid();
            int marker;
            do {
                marker = input.readUnsignedByte();
                position++;
            } while (marker == 0xff);
            position++;
            if (marker == 0xd9 || marker == 0 || marker == 0xd8) throw invalid();
            int length = input.readUnsignedShort();
            if (length < 2 || position + length > total) throw invalid();
            position += length;
            int payload = length - 2;
            if (marker == 0xe1 && payload >= 14) {
                byte[] data = input.readNBytes(payload);
                if (data.length != payload) throw invalid();
                if (data[0] == 'E' && data[1] == 'x' && data[2] == 'i' && data[3] == 'f'
                        && data[4] == 0 && data[5] == 0) orientation = exif(data, 6);
            } else {
                input.skipNBytes(payload);
            }
            if (marker == 0xda) {
                long remaining = total - position;
                if (remaining < 3) throw invalid();
                input.skipNBytes(Math.max(0, remaining - 4096));
                byte[] tail = input.readNBytes((int) Math.min(remaining, 4096));
                for (int i = tail.length - 1; i > 0; i--) {
                    if ((tail[i - 1] & 255) == 0xff && (tail[i] & 255) == 0xd9) return orientation;
                }
                throw invalid();
            }
        }
        throw invalid();
    }

    private static int png(DataInputStream input, long remaining) throws IOException {
        input.skipNBytes(8);
        remaining -= 8;
        byte[] buffer = new byte[8192];
        boolean header = false;
        boolean pixels = false;
        int orientation = 1;
        CRC32 crc = new CRC32();
        for (int chunk = 0; chunk < 16_384 && remaining >= 12; chunk++) {
            long length = Integer.toUnsignedLong(input.readInt());
            byte[] tag = input.readNBytes(4);
            if (length > remaining - 12) throw invalid();
            int kind = ByteBuffer.wrap(tag).getInt();
            if (!header && (kind != 0x49484452 || length != 13)) throw invalid();
            header = true;
            if (kind == 0x49444154) pixels |= length > 0;
            crc.reset();
            crc.update(tag);
            if (kind == 0x65584966 && length >= 8 && length <= 65536) {
                byte[] data = input.readNBytes((int) length);
                if (data.length != length) throw invalid();
                crc.update(data);
                orientation = exif(data, 0);
            } else {
                for (long left = length; left > 0;) {
                    int count = (int) Math.min(left, buffer.length);
                    input.readFully(buffer, 0, count);
                    crc.update(buffer, 0, count);
                    left -= count;
                }
            }
            if (Integer.toUnsignedLong(input.readInt()) != crc.getValue()) throw invalid();
            remaining -= length + 12;
            if (kind == 0x49454e44 && length == 0 && remaining == 0 && pixels) return orientation;
        }
        throw invalid();
    }

    private static ImageUploadMetadata gif(DataInputStream input) throws IOException {
        input.skipNBytes(6);
        int width = Short.toUnsignedInt(Short.reverseBytes(input.readShort()));
        int height = Short.toUnsignedInt(Short.reverseBytes(input.readShort()));
        validateDimensions(width, height);
        int flags = input.readUnsignedByte();
        input.skipNBytes(2);
        if ((flags & 128) != 0) input.skipNBytes(3L << ((flags & 7) + 1));
        long pixels = 0;
        int frames = 0;
        while (true) {
            switch (input.readUnsignedByte()) {
                case 0x3b:
                    if (frames == 0) throw invalid();
                    return new ImageUploadMetadata(width, height, 1);
                case 0x21:
                    input.readUnsignedByte();
                    skipGifBlocks(input);
                    break;
                case 0x2c:
                    input.skipNBytes(4);
                    int w = Short.toUnsignedInt(Short.reverseBytes(input.readShort()));
                    int h = Short.toUnsignedInt(Short.reverseBytes(input.readShort()));
                    validateDimensions(w, h);
                    pixels += Math.max((long) w * h, (long) width * height);
                    if (++frames > 500 || pixels > 160_000_000L) throw invalid();
                    int frameFlags = input.readUnsignedByte();
                    if ((frameFlags & 128) != 0) input.skipNBytes(3L << ((frameFlags & 7) + 1));
                    if (input.readUnsignedByte() > 8) throw invalid();
                    skipGifBlocks(input);
                    break;
                default:
                    throw invalid();
            }
        }
    }

    private static void skipGifBlocks(DataInputStream input) throws IOException {
        int count;
        while ((count = input.readUnsignedByte()) != 0) input.skipNBytes(count);
    }

    private static ImageUploadMetadata webp(InputStream source, long length) throws IOException {
        if (length < 26) throw invalid();
        try (var input = new DataInputStream(new BufferedInputStream(source))) {
            input.skipNBytes(4);
            if (Integer.toUnsignedLong(Integer.reverseBytes(input.readInt())) + 8 != length) throw invalid();
            input.skipNBytes(4);
            long left = length - 12;
            int width = 0;
            int height = 0;
            boolean pixels = false;
            int orientation = 1;
            int frames = 0;
            long totalFramePixels = 0;
            for (int chunk = 0; chunk < 16_384 && left >= 8; chunk++) {
                int tag = input.readInt();
                long size = Integer.toUnsignedLong(Integer.reverseBytes(input.readInt()));
                long padded = size + (size & 1);
                if (padded > left - 8) throw invalid();
                int consumed = 0;
                if (tag == 0x56503858 || tag == 0x414e4d46) {
                    boolean frame = tag == 0x414e4d46;
                    int header = frame ? 16 : 10;
                    if (size < header) throw invalid();
                    byte[] b = input.readNBytes(header);
                    int offset = frame ? 6 : 4;
                    int w = 1 + u24(b, offset);
                    int h = 1 + u24(b, offset + 3);
                    validateDimensions(w, h);
                    if (frame) {
                        if (width == 0 || w + 2L * u24(b, 0) > width
                                || h + 2L * u24(b, 3) > height || size <= 24) throw invalid();
                        totalFramePixels += (long) width * height;
                        if (++frames > 500 || totalFramePixels > 160_000_000L) throw invalid();
                        pixels = true;
                    } else {
                        width = w;
                        height = h;
                    }
                    consumed = header;
                } else if (tag == 0x56503820 || tag == 0x5650384c) {
                    boolean lossless = tag == 0x5650384c;
                    int header = lossless ? 5 : 10;
                    if (size <= header) throw invalid();
                    byte[] b = input.readNBytes(header);
                    int w;
                    int h;
                    if (lossless) {
                        if ((b[0] & 255) != 0x2f) throw invalid();
                        int bits = ByteBuffer.wrap(b, 1, 4).order(ByteOrder.LITTLE_ENDIAN).getInt();
                        w = 1 + (bits & 0x3fff);
                        h = 1 + ((bits >>> 14) & 0x3fff);
                    } else {
                        if ((b[0] & 1) != 0 || (b[3] & 255) != 0x9d
                                || b[4] != 1 || b[5] != 0x2a) throw invalid();
                        w = ((b[6] & 255) | (b[7] & 255) << 8) & 0x3fff;
                        h = ((b[8] & 255) | (b[9] & 255) << 8) & 0x3fff;
                    }
                    validateDimensions(w, h);
                    if (width != 0 && (w != width || h != height)) throw invalid();
                    width = w;
                    height = h;
                    pixels = true;
                    consumed = header;
                } else if (tag == 0x45584946 && size >= 8 && size <= 65536) {
                    byte[] data = input.readNBytes((int) size);
                    orientation = exif(data, data[0] == 'E' && data[1] == 'x' ? 6 : 0);
                    consumed = data.length;
                }
                input.skipNBytes(padded - consumed);
                left -= 8 + padded;
            }
            if (!pixels || left != 0) throw invalid();
            return new ImageUploadMetadata(width, height, orientation);
        }
    }

    private static int u24(byte[] data, int offset) {
        return (data[offset] & 255) | (data[offset + 1] & 255) << 8 | (data[offset + 2] & 255) << 16;
    }

    private static int exif(byte[] data, int offset) {
        if (data.length - offset < 8) return 1;
        ByteBuffer tiff = ByteBuffer.wrap(data, offset, data.length - offset).slice();
        int order = tiff.getShort() & 0xffff;
        if (order == 0x4949) tiff.order(ByteOrder.LITTLE_ENDIAN);
        else if (order != 0x4d4d) return 1;
        if (tiff.getShort() != 42) return 1;
        int ifd = tiff.getInt();
        if (ifd < 8 || ifd > tiff.capacity() - 2) return 1;
        tiff.position(ifd);
        int count = tiff.getShort() & 0xffff;
        for (int i = 0; i < count && tiff.remaining() >= 12; i++) {
            int tag = tiff.getShort() & 0xffff;
            int type = tiff.getShort() & 0xffff;
            int values = tiff.getInt();
            int value = tiff.getShort() & 0xffff;
            tiff.getShort();
            if (tag == 0x112 && type == 3 && values == 1 && value >= 1 && value <= 8) return value;
        }
        return 1;
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid or incomplete image data");
    }
}
