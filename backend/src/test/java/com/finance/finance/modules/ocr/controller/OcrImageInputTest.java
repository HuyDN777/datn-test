package com.finance.finance.modules.ocr.controller;

import com.finance.finance.common.upload.FileUploadValidator;
import com.finance.finance.common.upload.MediaThumbnails;
import com.finance.finance.modules.account.repository.AccountRepository;
import com.finance.finance.modules.category.repository.CategoryRepository;
import com.finance.finance.modules.ocr.repository.ReceiptRepository;
import com.finance.finance.modules.ocr.service.OcrService;
import com.finance.finance.modules.transaction.service.TransactionService;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OcrImageInputTest {
    @Test
    void validOcrInputIsForwardedByteForByte() throws Exception {
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(900, 650, BufferedImage.TYPE_INT_RGB), "jpg", output);
        byte[] source = output.toByteArray();
        var rest = mock(RestTemplate.class);
        var service = new OcrService(rest, mock(ReceiptRepository.class), mock(TransactionService.class),
                mock(AccountRepository.class), mock(CategoryRepository.class), new FileUploadValidator(),
                mock(MediaThumbnails.class), mock(PlatformTransactionManager.class));
        ReflectionTestUtils.setField(service, "aiServiceUrl", "http://fixture.invalid");
        Files.createDirectories(Path.of("uploads", "receipts"));
        when(rest.exchange(anyString(), eq(HttpMethod.POST), any(HttpEntity.class), eq(OcrService.AiReceiptResult.class)))
                .thenAnswer(call -> {
                    HttpEntity<?> multipart = call.getArgument(2);
                    MultiValueMap<?, ?> parts = (MultiValueMap<?, ?>) multipart.getBody();
                    var resource = (ByteArrayResource) parts.get("file").getFirst();
                    assertArrayEquals(source, resource.getByteArray());
                    throw new ResourceAccessException("Fixture stops at the OCR boundary");
                });
        var upload = new MockMultipartFile("image", "original.jpg", "image/jpeg", source);
        assertThrows(ResourceAccessException.class, () -> service.scanReceipt(UUID.randomUUID(), upload));
    }
}
