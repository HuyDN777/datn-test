package com.finance.finance.modules.notification.engine;

import org.springframework.stereotype.Component;

import java.time.Instant;

@Component
public class NotificationJobClock {
    public Instant now() { return Instant.now(); }
}
