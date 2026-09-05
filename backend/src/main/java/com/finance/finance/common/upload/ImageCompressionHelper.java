package com.finance.finance.common.upload;

import com.finance.finance.common.exception.BusinessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageReadParam;
import javax.imageio.ImageReader;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.FileImageOutputStream;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.awt.RenderingHints;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.concurrent.Semaphore;
import java.util.function.BooleanSupplier;
import org.springframework.beans.factory.annotation.Autowired;

@Component
public class ImageCompressionHelper {

    private final Semaphore processingSlots = new Semaphore(2);
    @Autowired(required = false)
    private MediaMetrics metrics;

    public record SavedImage(String filename, String contentType, long sizeBytes, Integer width, Integer height) {}

    public SavedImage saveCompressed(MultipartFile file, Path directory, String baseFilename,
                                     FileUploadValidator.ValidatedUpload validated, int maxDimension, float jpegQuality)
            throws IOException {
        var metadata = validated.metadata() != null ? validated.metadata()
                : ImageUploadMetadata.inspect(file::getInputStream, file.getSize(), validated.contentType());
        Files.createDirectories(directory);
        if (Math.max(metadata.width(), metadata.height()) <= maxDimension
                || "image/gif".equals(validated.contentType()) || "image/webp".equals(validated.contentType())) {
            String filename = baseFilename + validated.extension();
            Path temporary = Files.createTempFile(directory, ".image-", ".tmp");
            try {
                try (var input = file.getInputStream()) {
                    Files.copy(input, temporary, StandardCopyOption.REPLACE_EXISTING);
                }
                Files.move(temporary, directory.resolve(filename), StandardCopyOption.ATOMIC_MOVE);
            } finally {
                Files.deleteIfExists(temporary);
            }
            return new SavedImage(filename, validated.contentType(), file.getSize(),
                    metadata.displayWidth(), metadata.displayHeight());
        }

        BufferedImage image;
        if (!processingSlots.tryAcquire()) {
            if (metrics != null) metrics.event("upload.busy");
            throw new BusinessException("Image processing is busy. Please retry.", "IMAGE_PROCESSING_BUSY",
                    HttpStatus.TOO_MANY_REQUESTS, 2);
        }
        long started = startProcessing();
        try {
            image = resize(file::getInputStream, metadata, maxDimension);
            boolean alpha = image.getColorModel().hasAlpha();
            String filename = baseFilename + (alpha ? ".png" : ".jpg");
            Path target = directory.resolve(filename);
            writeAtomically(image, target, alpha, jpegQuality, Long.MAX_VALUE, () -> true);
            return new SavedImage(filename, alpha ? "image/png" : "image/jpeg", Files.size(target),
                    image.getWidth(), image.getHeight());
        } finally {
            finishProcessing(started, "upload");
        }
    }

    boolean createThumbnail(Path source, Path target, String contentType, int maxDimension, float quality,
                            BooleanSupplier publish)
            throws IOException {
        if ("image/webp".equals(contentType)) return false;
        long originalBytes = Files.size(source);
        ImageUploadMetadata.Source input = () -> Files.newInputStream(source);
        var metadata = ImageUploadMetadata.inspect(input, originalBytes, contentType);
        if (Math.max(metadata.width(), metadata.height()) <= maxDimension) return false;

        if (!processingSlots.tryAcquire()) {
            throw new BusinessException("Image processing is busy. Please retry.", "IMAGE_PROCESSING_BUSY",
                    HttpStatus.TOO_MANY_REQUESTS, 2);
        }
        long started = startProcessing();
        try {
            BufferedImage image = resize(input, metadata, maxDimension);
            boolean alpha = image.getColorModel().hasAlpha();
            Path output = target.resolveSibling(target.getFileName() + (alpha ? ".png" : ".jpg"));
            return writeAtomically(image, output, alpha, quality, originalBytes, publish);
        } finally {
            finishProcessing(started, "thumbnail");
        }
    }

    private long startProcessing() {
        if (metrics != null) metrics.active.incrementAndGet();
        return System.nanoTime();
    }

    private void finishProcessing(long started, String operation) {
        if (metrics != null) {
            metrics.active.decrementAndGet();
        }
        processingSlots.release();
        if (metrics != null) metrics.time("processing", operation, started);
    }

    private BufferedImage resize(ImageUploadMetadata.Source source, ImageUploadMetadata metadata, int maxDimension)
            throws IOException {
        int edge = Math.max(metadata.width(), metadata.height());
        int subsampling = Math.max(1, edge / maxDimension);
        try (var input = source.open(); var stream = new MemoryCacheImageInputStream(input)) {
            var readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) throw new IllegalArgumentException("Invalid image data");
            ImageReader reader = readers.next();
            try {
                reader.setInput(stream, true, true);
                ImageReadParam param = reader.getDefaultReadParam();
                param.setSourceSubsampling(subsampling, subsampling, 0, 0);
                BufferedImage sampled = reader.read(0, param);
                double scale = (double) maxDimension / edge;
                int targetWidth = Math.max(1, (int) Math.round(metadata.displayWidth() * scale));
                int targetHeight = Math.max(1, (int) Math.round(metadata.displayHeight() * scale));
                return draw(sampled, targetWidth, targetHeight, metadata.orientation());
            } catch (javax.imageio.IIOException e) {
                throw new IllegalArgumentException("Invalid image data", e);
            } finally {
                reader.dispose();
            }
        }
    }

    private BufferedImage draw(BufferedImage sampled, int width, int height, int orientation) {
        int sourceWidth = sampled.getWidth();
        int sourceHeight = sampled.getHeight();
        AffineTransform transform = AffineTransform.getScaleInstance(
                (double) width / (orientation >= 5 ? sourceHeight : sourceWidth),
                (double) height / (orientation >= 5 ? sourceWidth : sourceHeight));
        transform.concatenate(switch (orientation) {
            case 2 -> new AffineTransform(-1, 0, 0, 1, sourceWidth, 0);
            case 3 -> new AffineTransform(-1, 0, 0, -1, sourceWidth, sourceHeight);
            case 4 -> new AffineTransform(1, 0, 0, -1, 0, sourceHeight);
            case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
            case 6 -> new AffineTransform(0, 1, -1, 0, sourceHeight, 0);
            case 7 -> new AffineTransform(0, -1, -1, 0, sourceHeight, sourceWidth);
            case 8 -> new AffineTransform(0, -1, 1, 0, 0, sourceWidth);
            default -> new AffineTransform();
        });
        BufferedImage output = new BufferedImage(width, height, sampled.getColorModel().hasAlpha()
                ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB);
        var graphics = output.createGraphics();
        try {
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            graphics.drawImage(sampled, transform, null);
            return output;
        } finally {
            graphics.dispose();
            sampled.flush();
        }
    }

    private boolean writeAtomically(BufferedImage image, Path destination, boolean alpha, float quality, long limit,
                                    BooleanSupplier publish)
            throws IOException {
        Files.createDirectories(destination.getParent());
        Path temporary = Files.createTempFile(destination.getParent(), ".image-", ".tmp");
        try {
            ImageWriter writer = ImageIO.getImageWritersByFormatName(alpha ? "png" : "jpeg").next();
            try {
                try (var stream = new FileImageOutputStream(temporary.toFile())) {
                    writer.setOutput(stream);
                    ImageWriteParam settings = writer.getDefaultWriteParam();
                    if (!alpha) {
                        settings.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                        settings.setCompressionQuality(quality);
                    }
                    writer.write(null, new IIOImage(image, null, null), settings);
                }
            } finally {
                writer.dispose();
            }
            if (Files.size(temporary) >= limit || !publish.getAsBoolean()) return false;
            Files.move(temporary, destination, StandardCopyOption.ATOMIC_MOVE);
            return true;
        } finally {
            image.flush();
            Files.deleteIfExists(temporary);
        }
    }
}
