package com.finance.finance.common.upload;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.regex.Pattern;

@Component
@Order(-110)
public class MediaRequestMetrics extends OncePerRequestFilter {
    private static final Pattern CHAT = Pattern.compile("/api/v1/groups/[^/]+/messages/attachments/[^/]+/?");
    private static final Pattern UPLOAD = Pattern.compile("/api/v1/(users/me/avatar|transactions/[^/]+/attachments"
            + "|groups/[^/]+/(messages/upload|child-wallets/avatar)|ocr/receipts)/?");
    private final MediaMetrics metrics;

    MediaRequestMetrics(MediaMetrics metrics) {
        this.metrics = metrics;
    }

    public static String route(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        if (path.startsWith("/uploads/avatars/")) return "avatar";
        if (path.startsWith("/uploads/receipts/")) return "receipt";
        if (CHAT.matcher(path).matches()) return "chat_attachment";
        if ("POST".equals(request.getMethod()) && UPLOAD.matcher(path).matches()) return "upload";
        return null;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String route = route(request);
        if (route == null) {
            chain.doFilter(request, response);
            return;
        }
        long started = System.nanoTime();
        int status = 500;
        try {
            chain.doFilter(request, response);
            status = response.getStatus();
        } finally {
            String length = response.getHeader(HttpHeaders.CONTENT_LENGTH);
            long bytes = "upload".equals(route) ? request.getContentLengthLong()
                    : (status == 200 || status == 206) && "GET".equals(request.getMethod()) && length != null
                    ? Long.parseLong(length) : -1;
            metrics.request(route, status, bytes, started);
        }
    }
}
