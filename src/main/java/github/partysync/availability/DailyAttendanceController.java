package github.partysync.availability;

import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/groups/{groupId}/attendance/today")
public class DailyAttendanceController {
    private final DailyAttendanceService service;
    public DailyAttendanceController(DailyAttendanceService service) { this.service=service; }

    @GetMapping
    public DailyAttendanceService.Today get(@PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal principal) {
        return service.get(groupId,principal);
    }
    @PutMapping
    public DailyAttendanceService.Today set(@PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal principal,
                                           @RequestBody DailyAttendanceService.Update update) {
        return service.set(groupId,principal,update);
    }
}
