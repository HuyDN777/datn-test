package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.ObjectMapper;
import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.modules.admin.monitoring.ServiceHealthMonitor;
import com.finance.finance.modules.audit.service.SystemAuditService;
import com.finance.finance.modules.audit.service.SystemAuditViewerService;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.support.TestPropertySourceUtils;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class GatewayManagementTest {
    @Configuration
    @EnableMethodSecurity
    static class MethodSecurity {}

    @Test
    void validatesFiltersAndProtectsCsvCells() {
        assertThrows(BusinessException.class,() -> GatewayHistory.filter(Map.of("window","99d")));
        assertThrows(BusinessException.class,() -> GatewayHistory.filter(Map.of("alias","' OR 1=1")));
        var filter = GatewayHistory.filter(Map.of("window","1h","alias","key_1"));
        assertTrue(filter.where().contains("test_mode IS NULL"));
        assertTrue(filter.where().contains("alias=:alias"));
        assertEquals("\"'=SUM(1,1)\"", GatewayHistory.csvCell("=SUM(1,1)"));
    }

    @Test
    void validatesBoundedLiveAndMockFixtureAndComputesPercentiles() {
        var valid = new GatewayLoadTests.Spec("MOCK","FINAI",100,100,20,100,0);
        assertDoesNotThrow(() -> GatewayLoadTests.validate(valid));
        assertThrows(BusinessException.class,() -> GatewayLoadTests.validate(
                new GatewayLoadTests.Spec("LIVE","FINAI",2,6,30,6,500)));
        var probes = List.of(new GatewayLoadTests.Probe(true,10,200,8d,0d,"mock_1",null,5),
                new GatewayLoadTests.Probe(false,90,429,null,10d,null,"rate",0));
        var summary = GatewayLoadTests.summarize(probes,1_000_000_000L);
        assertEquals(90L,summary.get("p95LatencyMs"));
        assertEquals(50d,summary.get("http429Rate"));
    }

    @Test
    void methodSecuritySeparatesUserAdminAndConfirmedSuperAdmin() {
        var monitor = mock(GatewayMonitor.class);
        var mapper = new ObjectMapper();
        var history = mock(GatewayHistory.class);
        var management = mock(GatewayManagement.class);
        var confirmation = mock(SystemAuditViewerService.class);
        var users = mock(UserRepository.class);
        try (var context = new AnnotationConfigApplicationContext()) {
            TestPropertySourceUtils.addInlinedPropertiesToEnvironment(context, "app.admin.username=admin_ops",
                    "app.admin.email=ops@example.invalid");
            context.register(MethodSecurity.class);
            context.registerBean(AdminGatewayController.class, () ->
                new AdminGatewayController(monitor,history,management,mock(GatewayAlerts.class),
                        mock(GatewayLoadTests.class),mock(GatewayClient.class),mock(ServiceHealthMonitor.class),
                        confirmation,users,mapper));
            context.refresh();
            var api = context.getBean(AdminGatewayController.class);
            var admin = User.builder().id(UUID.randomUUID()).username("admin_ops").email("ops@example.invalid").build();
            set(admin,"ROLE_USER");
            assertThrows(AccessDeniedException.class,api::configDefaults);
            set(admin,"ROLE_ADMIN");
            when(management.defaults()).thenReturn(mapper.createObjectNode());
            assertNotNull(api.configDefaults());
            assertThrows(BusinessException.class,() -> api.validate(mapper.createObjectNode(),SecurityContextHolder.getContext()
                    .getAuthentication(),"token"));
            when(users.findByUsername("admin_ops")).thenReturn(java.util.Optional.of(admin));
            when(management.validate(any())).thenReturn(mapper.createObjectNode());
            assertNotNull(api.validate(mapper.createObjectNode(),SecurityContextHolder.getContext().getAuthentication(),"token"));
            verify(confirmation).verifyUnlockToken(admin.getId(),"token");
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    private static void set(User user,String role) {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(user,"",List.of(new SimpleGrantedAuthority(role))));
    }
}
