package com.finance.finance;

import com.finance.finance.common.security.JwtTokenProvider;
import com.finance.finance.common.upload.ImageCompressionHelper;
import com.finance.finance.common.upload.MediaThumbnails;
import com.finance.finance.modules.auth.service.TokenService;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.repository.UserRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@EnabledIfEnvironmentVariable(named = "FINORA_MEDIA_DB_TEST", matches = "true")
class PhaseZeroMediaIntegrationTest {
    @Autowired WebApplicationContext web;
    @Autowired JwtTokenProvider jwt;
    @Autowired TokenService sessions;
    @Autowired UserRepository users;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired ImageCompressionHelper images;

    @Test
    void publicAvatarSupportsBothHttpValidators() throws Exception {
        Path root = Files.createDirectories(Path.of("uploads", "avatars"));
        Path file = Files.createTempFile(root, "cache-fixture-", ".jpg");
        try {
            Files.write(file, jpeg());
            String route = "/uploads/avatars/" + file.getFileName();
            MockMvc mvc = mvc();
            var response = mvc.perform(get(route)).andExpect(status().isOk())
                    .andExpect(header().exists("ETag")).andExpect(header().exists("Last-Modified"))
                    .andReturn().getResponse();
            mvc.perform(get(route).header("If-None-Match", response.getHeader("ETag")))
                    .andExpect(status().isNotModified()).andExpect(content().bytes(new byte[0]));
            mvc.perform(get(route).header("If-Modified-Since", response.getHeader("Last-Modified")))
                    .andExpect(status().isNotModified());
        } finally {
            Files.deleteIfExists(file);
        }
    }

    @Test
    @Transactional
    void saturatedAvatarAndChatUploadReturnRetryAfterWithoutPublishingAnAttachment() throws Exception {
        User owner = user();
        String token = token(owner);
        UUID group = UUID.randomUUID();
        jdbc.update("insert into core.groups (id,name,group_type,owner_id) values (?,?,'FAMILY',?)",
                group, "Media concurrency fixture", owner.getId());
        jdbc.update("insert into core.group_members (group_id,user_id,role) values (?,?,'OWNER')", group, owner.getId());

        Semaphore slots = (Semaphore) ReflectionTestUtils.getField(images, "processingSlots");
        slots.acquire(2);
        try {
            var upload = new MockMultipartFile("file", "fixture.jpg", "image/jpeg", jpeg(1800, 1200));
            for (String route : new String[]{"/api/v1/users/me/avatar",
                    "/api/v1/groups/" + group + "/messages/upload",
                    "/api/v1/groups/" + group + "/child-wallets/avatar"}) {
                mvc().perform(multipart(route).file(upload).header("Authorization", token))
                        .andExpect(status().isTooManyRequests()).andExpect(header().string("Retry-After", "2"))
                        .andExpect(jsonPath("$.errorCode").value("IMAGE_PROCESSING_BUSY"));
            }
            assertEquals(0, jdbc.queryForObject("select count(*) from core.group_messages where group_id=?",
                    Integer.class, group));
        } finally {
            slots.release(2);
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "FINORA_MEDIA_LOAD_JPEG", matches = ".+")
    void benchmarkConcurrentGroupUploadsWithBoundedRetries() throws Exception {
        record Attempt(int firstStatus, int lastStatus, int busyResponses, long uploadMillis, long flowMillis) {}
        record Client(String token, UUID group) {}
        byte[] jpeg = Files.readAllBytes(Path.of(System.getenv("FINORA_MEDIA_LOAD_JPEG")));
        var upload = new MockMultipartFile("file", "benchmark.jpg", "image/jpeg", jpeg);
        var clients = new ArrayList<Client>();
        var groups = new ArrayList<UUID>();
        for (int groupIndex = 0; groupIndex < 2; groupIndex++) {
            UUID group = UUID.randomUUID();
            groups.add(group);
            for (int index = 0; index < 4; index++) {
                User member = user();
                if (index == 0) {
                    jdbc.update("insert into core.groups (id,name,group_type,owner_id) values (?,?,'FAMILY',?)",
                            group, "Media load fixture", member.getId());
                }
                jdbc.update("insert into core.group_members (group_id,user_id,role) values (?,?,?)",
                        group, member.getId(), index == 0 ? "OWNER" : "MEMBER");
                clients.add(new Client(token(member), group));
            }
        }

        MockMvc mvc = mvc();
        var barrier = new CyclicBarrier(clients.size());
        var files = new ConcurrentLinkedQueue<Path>();
        try (var threads = Executors.newFixedThreadPool(clients.size())) {
            var pending = new ArrayList<Future<Attempt>>();
            for (Client client : clients) {
                pending.add(threads.submit(() -> {
                    String messages = "/api/v1/groups/" + client.group() + "/messages";
                    barrier.await(10, TimeUnit.SECONDS);
                    long start = System.nanoTime();
                    long uploadMillis = 0;
                    int first = 0, last = 0, busy = 0;
                    for (int retry = 0; retry <= 2; retry++) {
                        var res = mvc.perform(multipart(messages + "/upload").file(upload)
                                .header("Authorization", client.token())).andReturn().getResponse();
                        uploadMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
                        last = res.getStatus();
                        if (retry == 0) first = last;
                        if (last == 201) {
                            var attachment = json.readTree(res.getContentAsString());
                            files.add(Path.of(attachment.get("fileKey").asText().substring(1)));
                            String body = json.writeValueAsString(Map.of(
                                    "messageType", "IMAGE", "attachments", java.util.List.of(attachment)));
                            String key = UUID.randomUUID().toString();
                            String messageId = null;
                            for (int send = 0; send < 2; send++) {
                                var message = mvc.perform(post(messages).contentType("application/json").content(body)
                                                .header("Authorization", client.token()).header("Idempotency-Key", key))
                                        .andExpect(status().isCreated()).andReturn().getResponse();
                                String id = json.readTree(message.getContentAsString()).get("id").asText();
                                if (send == 0) messageId = id;
                                else assertEquals(messageId, id);
                            }
                            break;
                        }
                        assertEquals(429, last);
                        assertEquals("IMAGE_PROCESSING_BUSY",
                                json.readTree(res.getContentAsString()).get("errorCode").asText());
                        busy++;
                        if (retry < 2) {
                            long delay = Math.max(2000L << retry, Long.parseLong(res.getHeader("Retry-After")) * 1000L);
                            Thread.sleep(delay + ThreadLocalRandom.current().nextLong(500));
                        }
                    }
                    return new Attempt(first, last, busy, uploadMillis,
                            TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start));
                }));
            }
            var results = new ArrayList<Attempt>();
            for (var future : pending) results.add(future.get(45, TimeUnit.SECONDS));
            long successes = results.stream().filter(row -> row.lastStatus() == 201).count();
            assertEquals(successes, jdbc.queryForObject(
                    "select count(*) from core.group_messages where group_id in (?,?)", Long.class, groups.toArray()));
            assertEquals(successes, jdbc.queryForObject("""
                    select count(*) from core.group_message_attachments a join core.group_messages m
                    on a.message_id=m.id where m.group_id in (?,?)
                    """, Long.class, groups.toArray()));
            System.out.printf("Media load bytes=%d users=%d groups=%d first201=%d first429=%d "
                            + "total429=%d final201=%d upload_ms=%d flow_ms=%d%n",
                    jpeg.length, clients.size(), groups.size(), results.stream().filter(r -> r.firstStatus() == 201).count(),
                    results.stream().filter(r -> r.firstStatus() == 429).count(),
                    results.stream().mapToInt(Attempt::busyResponses).sum(), successes,
                    results.stream().mapToLong(Attempt::uploadMillis).max().orElseThrow(),
                    results.stream().mapToLong(Attempt::flowMillis).max().orElseThrow());
        } finally {
            for (Path file : files) {
                var sidecar = MediaThumbnails.existing(file);
                Files.deleteIfExists(file);
                if (sidecar.isPresent()) Files.deleteIfExists(sidecar.get());
            }
        }
    }

    @Test
    @Transactional
    void replacementChangesOnlyTheImageAndCanBeReadByItsOwner() throws Exception {
        User owner = user();
        User other = user();
        String ownerToken = token(owner);
        String otherToken = token(other);
        UUID account = UUID.randomUUID();
        UUID transaction = UUID.randomUUID();
        UUID category = expenseCategory();
        jdbc.update("insert into core.accounts (id,user_id,name,balance) values (?,?,?,?)",
                account, owner.getId(), "Media regression fixture", 3000);
        jdbc.update("""
                insert into core.transactions
                  (id,user_id,account_id,category_id,type,amount,currency_code,exchange_rate,base_amount,occurred_at,occurred_date,receipt_url)
                values (?,?,?,?,'EXPENSE',123,'VND',1,123,now(),current_date,?)
                """, transaction, owner.getId(), account, category, "/uploads/receipts/" + UUID.randomUUID() + ".jpg");
        String route = "/api/v1/transactions/" + transaction;
        byte[] jpeg = jpeg();
        MockMultipartFile upload = new MockMultipartFile("file", "receipt.jpg", "image/jpeg", jpeg);
        MockMvc mvc = mvc();
        mvc.perform(get(route).header("Authorization", ownerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.receiptImageStatus").value("UNVERIFIED"))
                .andExpect(jsonPath("$.receiptUrl").doesNotExist());
        mvc.perform(multipart(route + "/attachments").file(upload).header("Authorization", otherToken))
                .andExpect(status().isNotFound());
        long started = System.nanoTime();
        var result = mvc.perform(multipart(route + "/attachments").file(upload).header("Authorization", ownerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.receiptImageStatus").value("AVAILABLE"))
                .andReturn();
        long initialUploadNanos = System.nanoTime() - started;
        URI url = URI.create(json.readTree(result.getResponse().getContentAsString()).get("receiptUrl").asText());
        mvc.perform(get(url).header("Authorization", ownerToken))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(get(url).header("Authorization", otherToken)).andExpect(status().isForbidden());
        started = System.nanoTime();
        var retry = mvc.perform(multipart(route + "/attachments").file(upload).header("Authorization", ownerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.receiptImageStatus").value("AVAILABLE")).andReturn();
        long retryUploadNanos = System.nanoTime() - started;
        URI replacement = URI.create(json.readTree(retry.getResponse().getContentAsString()).get("receiptUrl").asText());
        assertNotEquals(url.getPath(), replacement.getPath());
        mvc.perform(get(url).header("Authorization", ownerToken)).andExpect(status().isForbidden());
        mvc.perform(get(replacement).header("Authorization", ownerToken)).andExpect(status().isOk());
        System.out.printf(java.util.Locale.ROOT, "Media fixture MockMvc upload: %d bytes, initial %.2f ms, repeat %.2f ms%n",
                jpeg.length, initialUploadNanos / 1_000_000.0, retryUploadNanos / 1_000_000.0);
        assertEquals(3000, jdbc.queryForObject("select balance from core.accounts where id=?", Integer.class, account));
        assertEquals(123, jdbc.queryForObject("select amount from core.transactions where id=?", Integer.class, transaction));
        assertEquals(category, jdbc.queryForObject("select category_id from core.transactions where id=?", UUID.class, transaction));
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", ownerToken)).andExpect(status().isOk());
        mvc.perform(get(replacement.getPath()).header("Authorization", ownerToken)).andExpect(status().isUnauthorized());
    }

    @Test
    @Transactional
    void childCanAttachAReceiptAndApproverHasCurrentScopedAccess() throws Exception {
        User child = user();
        User approver = user();
        User unprivileged = user();
        String childToken = token(child);
        String approverToken = token(approver);
        String unprivilegedToken = token(unprivileged);
        UUID group = UUID.randomUUID();
        UUID wallet = UUID.randomUUID();
        UUID receipt = UUID.randomUUID();
        UUID category = expenseCategory();
        jdbc.update("insert into core.groups (id,name,group_type,owner_id) values (?,?,'FAMILY',?)",
                group, "Media regression family", approver.getId());
        jdbc.update("insert into core.group_members (group_id,user_id,role) values (?,?,'OWNER'),(?,?,'MEMBER'),(?,?,'MEMBER')",
                group, approver.getId(), group, child.getId(), group, unprivileged.getId());
        jdbc.update("""
                insert into core.child_wallets (id,group_id,user_id,child_name,date_of_birth,privacy_level,require_approval_above)
                values (?,?,?,'Media fixture','2014-01-01','PARENT_SUPERVISED',1)
                """, wallet, group, child.getId());
        Path file = Files.createTempFile(Files.createDirectories(Path.of("uploads", "receipts")), "child-api-", ".jpg");
        byte[] original = jpeg(900, 600);
        Files.write(file, original);
        Path variant = Files.createDirectories(file.getParent().resolve(".thumbnails"))
                .resolve(MediaThumbnails.variantStem(file) + ".jpg");
        try {
            byte[] preview = jpeg(384, 256);
            Files.write(variant, preview);
            jdbc.update("insert into core.receipts (id,user_id,image_url) values (?,?,?)",
                    receipt, child.getId(), "/uploads/receipts/" + file.getFileName());
            String route = "/api/v1/groups/" + group + "/child-wallets/" + wallet + "/spend-requests";
            MockMvc mvc = mvc();
            var posted = mvc.perform(post(route).header("Authorization", childToken)
                            .contentType("application/json").content(json.writeValueAsBytes(Map.of(
                                    "amount", 35, "categoryId", category, "description", "Receipt fixture", "receiptId", receipt))))
                    .andExpect(status().isCreated()).andExpect(jsonPath("$.status").value("PENDING"))
                    .andReturn();
            URI childUrl = URI.create(json.readTree(posted.getResponse().getContentAsString()).get("imageKey").asText());
            mvc.perform(get(childUrl).header("Authorization", childToken)).andExpect(status().isOk());
            var page = mvc.perform(get(route).header("Authorization", approverToken))
                    .andExpect(status().isOk()).andReturn();
            var parentRequest = json.readTree(page.getResponse().getContentAsString()).path("content").get(0);
            URI viewerUrl = URI.create(parentRequest.get("imageKey").asText());
            URI thumbnail = URI.create(parentRequest.get("thumbnailKey").asText());
            mvc.perform(get(viewerUrl)).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store"));
            mvc.perform(get(thumbnail)).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store")).andExpect(content().bytes(preview));
            mvc.perform(get(route).header("Authorization", unprivilegedToken))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.content[0].imageKey").doesNotExist())
                    .andExpect(jsonPath("$.content[0].thumbnailKey").doesNotExist());
            jdbc.update("update core.group_members set role='MEMBER' where group_id=? and user_id=?", group, approver.getId());
            mvc.perform(get(viewerUrl)).andExpect(status().isNotFound());
            mvc.perform(get(thumbnail)).andExpect(status().isNotFound());
            mvc.perform(delete("/api/v1/ocr/receipts/{id}", receipt).header("Authorization", childToken))
                    .andExpect(status().isOk());
            mvc.perform(get(childUrl).header("Authorization", childToken)).andExpect(status().isNotFound());
            org.junit.jupiter.api.Assertions.assertTrue(Files.isRegularFile(file));
        } finally {
            Files.deleteIfExists(variant);
            Files.deleteIfExists(file);
        }
    }

    private UUID expenseCategory() {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into core.categories (id, name, kind, is_system) values (?,?,'EXPENSE',true)",
                id, "Fixture " + id);
        return id;
    }

    private User user() {
        return users.saveAndFlush(User.builder().email(UUID.randomUUID() + "@example.test").build());
    }

    private String token(User user) {
        return "Bearer " + SessionTestTokens.issue(jwt, sessions, user);
    }

    private MockMvc mvc() {
        return MockMvcBuilders.webAppContextSetup(web).apply(springSecurity()).build();
    }

    private byte[] jpeg() throws Exception {
        return jpeg(8, 8);
    }

    private byte[] jpeg(int width, int height) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "jpg", bytes);
        return bytes.toByteArray();
    }
}
