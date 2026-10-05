package com.finance.finance.common.pagination;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

public record HistoryCursor(LocalDateTime createdAt, UUID id) {
    public static final int MAX_PAGE_SIZE = 100;

    public static void validateSize(int size) {
        if (size < 1 || size > MAX_PAGE_SIZE) throw new IllegalArgumentException("size must be between 1 and 100");
    }

    public String encode(String scope) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(
                ("1|" + scope + "|" + createdAt + "|" + id).getBytes(StandardCharsets.UTF_8));
    }

    public static HistoryCursor decode(String token, String scope) {
        if (token == null) return null;
        try {
            if (token.length() > 512) throw new IllegalArgumentException();
            var parts = new String(Base64.getUrlDecoder().decode(token), StandardCharsets.UTF_8).split("[|]", -1);
            if (parts.length != 4 || !"1".equals(parts[0]) || !scope.equals(parts[1])) {
                throw new IllegalArgumentException();
            }
            var point = new HistoryCursor(LocalDateTime.parse(parts[2]), UUID.fromString(parts[3]));
            if (!point.encode(scope).equals(token)) throw new IllegalArgumentException();
            return point;
        } catch (IllegalArgumentException | java.time.DateTimeException ex) {
            throw new IllegalArgumentException("Invalid cursor for this history");
        }
    }

    public record Page<T>(List<T> items, boolean hasMore, String nextCursor) {
        public static <S,T> Page<T> slice(List<S> rows, int size, String scope,
                                        Function<S, HistoryCursor> cursor, Function<List<S>, List<T>> map) {
            boolean hasMore = rows.size() > size;
            var items = rows.subList(0, Math.min(size, rows.size()));
            return new Page<>(map.apply(items), hasMore, hasMore ? cursor.apply(items.getLast()).encode(scope) : null);
        }
    }
}
