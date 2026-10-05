package com.finance.finance.common.upload;

import com.finance.finance.common.exception.BusinessException;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.net.URLConnection;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

@Component
@RequiredArgsConstructor
@Slf4j
public class MediaThumbnails {
    private static final String SIDECAR_DIRECTORY = ".thumbnails";
    private static final String RECEIPT_PREFIX = "/uploads/receipts/";
    private static final int MAX_EDGE = 384;
    private static final long DEADLINE_NANOS = TimeUnit.SECONDS.toNanos(15);
    private final ImageCompressionHelper images;
    private record Job(Path source, String version) {}
    private final Set<Job> pending = ConcurrentHashMap.newKeySet();
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(16), Thread.ofPlatform().daemon().name("media-thumbnail").factory());
    private MediaMetrics metrics;

    @Autowired(required = false)
    void observe(MediaMetrics metrics) {
        this.metrics = metrics;
        metrics.gauge("thumbnail.queue", worker.getQueue(), queue -> queue.size());
    }

    public void afterCommit(Path source) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            enqueue(source);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                enqueue(source);
            }
        });
    }

    void enqueue(Path source) {
        Path normalized = source.toAbsolutePath().normalize();
        String version = variantStem(normalized);
        if (version == null) return;
        var job = new Job(normalized, version);
        if (!pending.add(job)) return;
        try {
            worker.execute(() -> {
                try {
                    generate(job);
                } finally {
                    pending.remove(job);
                }
            });
        } catch (RejectedExecutionException e) {
            pending.remove(job);
            event("queue.rejected");
        }
    }

    private void generate(Job job) {
        long started = System.nanoTime();
        try {
            boolean saved;
            try {
                saved = generateOnce(job.source(), job.version(), started);
            } catch (BusinessException busy) {
                Thread.sleep(150);
                saved = generateOnce(job.source(), job.version(), started);
            }
            event(saved ? "success" : expired(started) ? "timeout" : "skipped");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            event("failure");
            log.debug("Thumbnail generation failed ({})", e.getClass().getSimpleName());
        } finally {
            if (metrics != null) metrics.time("thumbnail", "generate", started);
        }
    }

    private void event(String outcome) {
        if (metrics != null) metrics.event("thumbnail." + outcome);
    }

    boolean generateOnce(Path source) throws IOException {
        return generateOnce(source.toAbsolutePath().normalize(), variantStem(source), System.nanoTime());
    }

    boolean generateOnce(Path source, String version, long started) throws IOException {
        if (version == null || !version.equals(variantStem(source)) || existing(source).isPresent()
                || expired(started)) return false;
        String type = URLConnection.guessContentTypeFromName(source.getFileName().toString());
        if (type == null || !type.startsWith("image/")) return false;
        Path directory = source.getParent().resolve(SIDECAR_DIRECTORY);
        if (Files.isSymbolicLink(directory)) return false;
        return images.createThumbnail(source, directory.resolve(version), type, MAX_EDGE, 0.76f,
                () -> !expired(started) && !worker.isShutdown() && !Thread.currentThread().isInterrupted()
                        && version.equals(variantStem(source)));
    }

    private static boolean expired(long started) {
        return System.nanoTime() - started >= DEADLINE_NANOS;
    }

    public static String variantStem(Path source) {
        if (source == null) return null;
        try {
            var info = Files.readAttributes(source, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            if (!info.isRegularFile()) return null;
            return source.getFileName() + ".v" + Long.toHexString(info.lastModifiedTime().to(TimeUnit.NANOSECONDS))
                    + "-" + Long.toHexString(info.size()) + "-" + Integer.toHexString(Objects.hashCode(info.fileKey()));
        } catch (IOException e) {
            return null;
        }
    }

    public static Optional<Path> existing(Path source) {
        String version = variantStem(source);
        if (version == null) return Optional.empty();
        source = source.toAbsolutePath().normalize();
        Path directory = source.getParent().resolve(SIDECAR_DIRECTORY);
        if (!Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();
        for (String extension : new String[]{".jpg", ".png"}) {
            Path candidate = directory.resolve(version + extension);
            if (Files.isRegularFile(candidate, LinkOption.NOFOLLOW_LINKS)) return Optional.of(candidate);
        }
        return Optional.empty();
    }

    public boolean previewAvailable(Path source) {
        boolean available = existing(source).isPresent();
        if (!available && source != null) event("fallback");
        return available;
    }

    public static Path receiptSource(String path) {
        if (path == null || !path.startsWith(RECEIPT_PREFIX)) return null;
        String name = path.substring(RECEIPT_PREFIX.length());
        if (!name.matches("[A-Za-z0-9_.-]+") || name.contains("..")) return null;
        return Path.of("uploads", "receipts", name);
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
        pending.clear();
    }
}
