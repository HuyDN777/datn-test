package com.finance.finance.common.upload;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Measurement;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.ToDoubleFunction;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;

@Component
public class MediaMetrics {
    private static final String PREFIX = "finora.media.";
    private final MeterRegistry registry;
    final AtomicInteger active = new AtomicInteger();

    public MediaMetrics(MeterRegistry registry) {
        this.registry = registry;
        gauge("processing.active", active, AtomicInteger::get);
        Path procStatus = Path.of("/proc/self/status");
        if (Files.isReadable(procStatus)) gauge("process.rss.bytes", procStatus, MediaMetrics::readRss);
    }

    private static double readRss(Path procStatus) {
        try (var lines = Files.lines(procStatus)) {
            return lines.filter(line -> line.startsWith("VmRSS:")).findFirst()
                    .map(line -> Long.parseLong(line.split("\\s+")[1]) * 1024.0)
                    .orElse(Double.NaN);
        } catch (IOException | NumberFormatException e) {
            return Double.NaN;
        }
    }

    <T> void gauge(String name, T owner, ToDoubleFunction<T> read) {
        Gauge.builder(PREFIX + name, owner, read).strongReference(true).register(registry);
    }

    void event(String name) {
        registry.counter(PREFIX + name).increment();
    }

    void time(String name, String operation, long started) {
        registry.timer(PREFIX + name + ".duration", "operation", operation)
                .record(System.nanoTime() - started, TimeUnit.NANOSECONDS);
    }

    void request(String route, int status, long bytes, long started) {
        registry.timer(PREFIX + "http.requests", "route", route, "status", Integer.toString(status))
                .record(System.nanoTime() - started, TimeUnit.NANOSECONDS);
        if (bytes >= 0) registry.counter(PREFIX + "http.bytes", "route", route).increment(bytes);
    }

    public Object snapshot() {
        return registry.getMeters().stream().filter(meter -> {
            String name = meter.getId().getName();
            return name.startsWith(PREFIX) || name.startsWith("jvm.memory.")
                    || name.startsWith("jvm.gc.") || name.equals("process.cpu.usage");
        }).map(meter -> Map.of("name", meter.getId().getName(), "tags", meter.getId().getTags(),
                "measurements", StreamSupport.stream(meter.measure().spliterator(), false)
                        .filter(value -> Double.isFinite(value.getValue()))
                        .collect(Collectors.toMap(Measurement::getStatistic, Measurement::getValue)))).toList();
    }
}
