package github.partysync.support;

import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.Map;

/** Authenticated support routes; administrative privileges are checked in the service on every call. */
@RestController
@RequestMapping("/api/service")
public class ServiceDeskController {
    private final ServiceDesk desk;
    public ServiceDeskController(ServiceDesk desk) { this.desk=desk; }

    @GetMapping("/admin/me")
    public Map<String,Boolean> adminMe(@AuthenticationPrincipal Object principal) {
        return Map.of("isAdmin", desk.admin(principal));
    }
    @PostMapping("/tickets")
    public ResponseEntity<ServiceDesk.Ticket> create(@AuthenticationPrincipal Object principal,
        @Valid @RequestBody ServiceDesk.Submit request) {
        return ResponseEntity.status(201).body(desk.submit(principal,request));
    }
    @GetMapping("/tickets")
    public List<ServiceDesk.Ticket> mine(@AuthenticationPrincipal Object principal) {
        return desk.myTickets(principal);
    }
    @GetMapping("/tickets/{id}")
    public ServiceDesk.Ticket one(@AuthenticationPrincipal Object principal,@PathVariable long id) {
        return desk.findOwned(principal,id);
    }
    @GetMapping("/notices")
    public List<ServiceDesk.Notice> notices() {
        return desk.notices(false,null);
    }
    @GetMapping("/admin/tickets")
    public List<ServiceDesk.Ticket> adminTickets(@AuthenticationPrincipal Object principal) {
        return desk.adminTickets(principal);
    }
    @GetMapping("/admin/tickets/page")
    public ServiceDesk.TicketPage adminTicketsPage(@AuthenticationPrincipal Object principal,
            @RequestParam(defaultValue="0") int page,
            @RequestParam(defaultValue="50") int size) {
        return desk.adminTicketsPage(principal,page,size);
    }
    @PatchMapping("/admin/tickets/{id}")
    public ServiceDesk.Ticket respond(@AuthenticationPrincipal Object principal,@PathVariable long id,
        @Valid @RequestBody ServiceDesk.Reply request) {
        return desk.reply(principal,id,request);
    }
    @GetMapping("/admin/notices")
    public List<ServiceDesk.Notice> allNotices(@AuthenticationPrincipal Object principal) {
        return desk.notices(true,principal);
    }
    @GetMapping("/admin/notices/page")
    public ServiceDesk.AdminPage<ServiceDesk.Notice> noticePage(@AuthenticationPrincipal Object principal,
        @RequestParam(defaultValue="0") int page, @RequestParam(defaultValue="50") int size) {
        return desk.noticePage(principal,page,size);
    }
    @PostMapping("/admin/notices")
    public ResponseEntity<ServiceDesk.Notice> notice(@AuthenticationPrincipal Object principal,
        @Valid @RequestBody ServiceDesk.NoticeInput request) {
        return ResponseEntity.status(201).body(desk.saveNotice(principal,request));
    }
    @PatchMapping("/admin/notices/{id}")
    public ServiceDesk.Notice updateNotice(@AuthenticationPrincipal Object principal,@PathVariable long id,
        @Valid @RequestBody ServiceDesk.NoticeInput input) {
        return desk.updateNotice(principal,id,input);
    }
    @DeleteMapping("/admin/notices/{id}")
    public ResponseEntity<Void> deleteNotice(@AuthenticationPrincipal Object principal,@PathVariable long id) {
        desk.deleteNotice(principal,id);
        return ResponseEntity.noContent().build();
    }
    @GetMapping("/admin/audit")
    public List<ServiceDesk.Audit> audit(@AuthenticationPrincipal Object principal) {
        return desk.audit(principal);
    }
}
