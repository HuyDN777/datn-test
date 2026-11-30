package com.finance.finance.common.upload;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

class ImageCompressionHelperTest {
    @TempDir Path directory;
    private final FileUploadValidator validator = new FileUploadValidator();
    private final ImageCompressionHelper images = new ImageCompressionHelper();

    @Test
    void jpegAlreadyAtTargetIsSavedByteForByte() throws Exception {
        var bytes = image(512, 400, "jpg", BufferedImage.TYPE_INT_RGB);
        var input = new MockMultipartFile("file", "photo.jpg", "image/jpeg", bytes);
        var saved = images.saveCompressed(input, directory, "unchanged",
                validator.validate(input, FileUploadValidator.Policy.AVATAR), 512, 0.82f);
        assertArrayEquals(bytes, Files.readAllBytes(directory.resolve(saved.filename())));
    }

    @Test
    void resizeAppliesExifOrientationAndReportsDisplayDimensions() throws Exception {
        byte[] source = image(800, 400, "jpg", BufferedImage.TYPE_INT_RGB);
        byte[] exif = { (byte) 0xff, (byte) 0xe1, 0, 34, 'E', 'x', 'i', 'f', 0, 0,
                'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0 };
        var bytes = new ByteArrayOutputStream();
        bytes.write(source, 0, 2);
        bytes.write(exif);
        bytes.write(source, 2, source.length - 2);
        var input = new MockMultipartFile("file", "oriented.jpg", "image/jpeg", bytes.toByteArray());
        var metadata = validator.validate(input, FileUploadValidator.Policy.GROUP_IMAGE);
        assertEquals(6, metadata.metadata().orientation());
        var saved = images.saveCompressed(input, directory, "oriented", metadata, 200, 0.82f);
        assertEquals(100, saved.width());
        assertEquals(200, saved.height());
    }

    @Test
    void thumbnailIsIndependentSmallerAndPreservesTransparency() throws Exception {
        byte[] bytes = image(1200, 800, "png", BufferedImage.TYPE_INT_ARGB);
        Path source = directory.resolve("source.png");
        Files.write(source, bytes);
        var thumbnails = new MediaThumbnails(images);
        try {
            assertTrue(thumbnails.generateOnce(source));
            Path thumbnail = MediaThumbnails.existing(source).orElseThrow();
            BufferedImage decoded = ImageIO.read(thumbnail.toFile());
            assertEquals(384, decoded.getWidth());
            assertEquals(256, decoded.getHeight());
            assertTrue(decoded.getColorModel().hasAlpha());
            assertTrue(Files.size(thumbnail) < bytes.length);
            assertArrayEquals(bytes, Files.readAllBytes(source));
            assertFalse(thumbnails.generateOnce(source));
            Files.delete(source);
            assertTrue(MediaThumbnails.existing(source).isEmpty());
        } finally {
            thumbnails.stop();
        }
    }

    @Test
    void thumbnailFailuresLeaveTheSourceAndAbsenceContinuesToSignalFallback() throws Exception {
        Path source = directory.resolve("corrupt.jpg");
        byte[] bytes = {1, 2, 3};
        Files.write(source, bytes);
        var thumbnails = new MediaThumbnails(images);
        try {
            assertThrows(IllegalArgumentException.class, () -> thumbnails.generateOnce(source));
            assertTrue(MediaThumbnails.existing(source).isEmpty());
            assertArrayEquals(bytes, Files.readAllBytes(source));
        } finally {
            thumbnails.stop();
        }
    }

    private byte[] image(int width, int height, String format, int type) throws Exception {
        var image = new BufferedImage(width, height, type);
        var graphics = image.createGraphics();
        graphics.setColor(new Color(12, 42, 168, 170));
        graphics.fillRect(12, 20, width / 2, height / 3);
        graphics.dispose();
        var output = new ByteArrayOutputStream();
        ImageIO.write(image, format, output);
        return output.toByteArray();
    }
}
