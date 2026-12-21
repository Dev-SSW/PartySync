package github.partysync.recruitment;

import github.partysync.groupmember.auth.MemberPrincipal;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import java.net.URI;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import static github.partysync.recruitment.RecruitmentService.*;

@RestController
@RequestMapping("/api/groups/{groupId}/recruitments")
public class RecruitmentController {
    private final RecruitmentService service;
    public RecruitmentController(RecruitmentService service) { this.service=service; }

    @GetMapping
    public Page list(@PathVariable @Positive long groupId, @AuthenticationPrincipal MemberPrincipal member,
                     @RequestParam(required=false) String status,
                     @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate date,
                     @RequestParam(defaultValue="0") int page,
                     @RequestParam(defaultValue="20") int size) {
        return service.list(groupId,member,status,page,size,date);
    }
    @GetMapping("/home")
    public HomeMeetings home(@PathVariable @Positive long groupId,@AuthenticationPrincipal MemberPrincipal member) {
        return service.home(groupId,member);
    }
    @GetMapping("/calendar")
    public java.util.List<CalendarDay> calendar(@PathVariable @Positive long groupId,@AuthenticationPrincipal MemberPrincipal member,
        @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
        @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to) {
        return service.calendar(groupId,member,from,to);
    }
    @GetMapping("/{id}")
    public Detail get(@PathVariable @Positive long groupId,@PathVariable @Positive long id,
                      @AuthenticationPrincipal MemberPrincipal member) {
        return service.get(groupId,id,member);
    }
    @PostMapping
    public ResponseEntity<Detail> create(@PathVariable @Positive long groupId,
                       @AuthenticationPrincipal MemberPrincipal member,
                       @RequestHeader("Idempotency-Key") String key,
                       @Valid @RequestBody Create request) {
        var created=service.create(groupId,member,key,request);
        return ResponseEntity.created(URI.create("/api/groups/"+groupId+"/recruitments/"+created.recruitmentId()))
            .body(created);
    }
    @PostMapping("/instant")
    public ResponseEntity<Detail> createInstant(@PathVariable @Positive long groupId,@AuthenticationPrincipal MemberPrincipal member,
        @RequestHeader("Idempotency-Key") String key,@Valid @RequestBody InstantCreate request) {
        var created=service.createInstant(groupId,member,key,request);
        return ResponseEntity.created(URI.create("/api/groups/"+groupId+"/recruitments/"+created.recruitmentId())).body(created);
    }
    @PatchMapping("/{id}")
    public Detail edit(@PathVariable @Positive long groupId,@PathVariable @Positive long id,
                       @AuthenticationPrincipal MemberPrincipal member,@Valid @RequestBody Edit request) {
        return service.edit(groupId,id,member,request);
    }
    @PutMapping("/{id}/my-response")
    public Detail vote(@PathVariable @Positive long groupId,@PathVariable @Positive long id,
                       @AuthenticationPrincipal MemberPrincipal member,@Valid @RequestBody Vote request) {
        return service.vote(groupId,id,member,request.response());
    }
    @PostMapping("/{id}/close")
    public ResponseEntity<Void> close(@PathVariable @Positive long groupId,@PathVariable @Positive long id,
                                      @AuthenticationPrincipal MemberPrincipal member) {
        service.close(groupId,id,member);
        return ResponseEntity.noContent().build();
    }
    @PostMapping("/{id}/confirm")
    public Detail confirm(@PathVariable @Positive long groupId,@PathVariable @Positive long id,
                          @AuthenticationPrincipal MemberPrincipal member) {
        return service.confirm(groupId,id,member);
    }
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable @Positive long groupId,@PathVariable @Positive long id,
                                       @AuthenticationPrincipal MemberPrincipal member) {
        service.delete(groupId,id,member);
        return ResponseEntity.noContent().build();
    }
}