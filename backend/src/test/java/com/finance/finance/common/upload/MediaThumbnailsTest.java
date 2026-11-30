package com.finance.finance.common.upload;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class MediaThumbnailsTest {
    @TempDir Path temp;

    @Test
    void deduplicatesRunningAndQueuedWorkAndRejectsTheSeventeenthWaitingTask() throws Exception {
        ImageCompressionHelper images = mock(ImageCompressionHelper.class);
        var registry = new SimpleMeterRegistry();
        var worker = new MediaThumbnails(images);
        worker.observe(new MediaMetrics(registry));
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var finished = new CountDownLatch(17);
        when(images.createThumbnail(any(), any(), anyString(), anyInt(), anyFloat(), any()))
                .thenAnswer(call -> {
                    started.countDown();
                    release.await(5, TimeUnit.SECONDS);
                    finished.countDown();
                    return false;
                });
        try {
            Path first = Files.writeString(temp.resolve("running.jpg"), "image");
            worker.enqueue(first);
            assertTrue(started.await(5, TimeUnit.SECONDS));
            worker.enqueue(first);
            for (int index = 0; index < 17; index++) {
                Path source = Files.writeString(temp.resolve(index + ".jpg"), "image");
                worker.enqueue(source);
                if (index < 16) worker.enqueue(source);
            }
            assertEquals(16, registry.get("finora.media.thumbnail.queue").gauge().value());
            assertEquals(1, registry.get("finora.media.thumbnail.queue.rejected").counter().count());
            release.countDown();
            assertTrue(finished.await(5, TimeUnit.SECONDS));
            verify(images, times(17)).createThumbnail(any(), any(), anyString(), anyInt(), anyFloat(), any());
        } finally {
            release.countDown();
            worker.stop();
        }
    }

    @Test
    void temporaryFilesAndDerivativesOfAReplacedOrDeletedSourceAreNeverSelected() throws Exception {
        Path source = Files.writeString(temp.resolve("source.jpg"), "source");
        Path folder = Files.createDirectory(temp.resolve(".thumbnails"));
        Files.writeString(folder.resolve(".image-123.tmp"), "partial");
        assertTrue(MediaThumbnails.existing(source).isEmpty());
        Path oldVariant = Files.writeString(folder.resolve(MediaThumbnails.variantStem(source) + ".jpg"), "complete");
        assertEquals(oldVariant, MediaThumbnails.existing(source).orElseThrow());
        Files.writeString(source, "new source");
        assertTrue(MediaThumbnails.existing(source).isEmpty());

        ImageCompressionHelper images = mock(ImageCompressionHelper.class);
        when(images.createThumbnail(any(), any(), anyString(), anyInt(), anyFloat(), any()))
                .thenAnswer(call -> {
                    Files.delete(source);
                    BooleanSupplier publish = call.getArgument(5);
                    assertFalse(publish.getAsBoolean());
                    return false;
                });
        var worker = new MediaThumbnails(images);
        try {
            assertFalse(worker.generateOnce(source));
            assertTrue(MediaThumbnails.existing(source).isEmpty());
        } finally {
            worker.stop();
        }
    }

    @Test
    void restartDiscardsAnInFlightPublicationAndAnExpiredJobDoesNotDecode() throws Exception {
        Path source = Files.writeString(temp.resolve("source.jpg"), "image");
        ImageCompressionHelper images = mock(ImageCompressionHelper.class);
        var worker = new MediaThumbnails(images);
        var started = new CountDownLatch(1);
        var finished = new CountDownLatch(1);
        var allowed = new java.util.concurrent.atomic.AtomicBoolean(true);
        when(images.createThumbnail(any(), any(), anyString(), anyInt(), anyFloat(), any()))
                .thenAnswer(call -> {
                    started.countDown();
                    try {
                        new CountDownLatch(1).await(10, TimeUnit.SECONDS);
                    } catch (InterruptedException ignored) {
                        // Some image readers consume the interrupt while finishing their work.
                    }
                    allowed.set(((BooleanSupplier) call.getArgument(5)).getAsBoolean());
                    finished.countDown();
                    return false;
                });
        try {
            assertFalse(worker.generateOnce(source, MediaThumbnails.variantStem(source),
                    System.nanoTime() - TimeUnit.SECONDS.toNanos(16)));
            verifyNoInteractions(images);
            worker.enqueue(source);
            assertTrue(started.await(5, TimeUnit.SECONDS));
            worker.stop();
            assertTrue(finished.await(5, TimeUnit.SECONDS));
            assertFalse(allowed.get());
            assertTrue(MediaThumbnails.existing(source).isEmpty());
        } finally {
            worker.stop();
        }
    }

    @Test
    void writeFailureLeavesTheOriginalAvailable() throws Exception {
        Path source = temp.resolve("write-failure.png");
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(1000, 1000,
                java.awt.image.BufferedImage.TYPE_INT_ARGB), "png", source.toFile());
        Files.writeString(temp.resolve(".thumbnails"), "not a directory");
        var worker = new MediaThumbnails(new ImageCompressionHelper());
        try {
            assertThrows(IOException.class, () -> worker.generateOnce(source));
            assertTrue(Files.isRegularFile(source));
            assertTrue(MediaThumbnails.existing(source).isEmpty());
        } finally {
            worker.stop();
        }
    }
}
