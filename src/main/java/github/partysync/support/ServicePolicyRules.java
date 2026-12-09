package github.partysync.support;
import github.partysync.common.ApiException;
import org.springframework.http.HttpStatus;
/** Self-declared eligibility, not identity verification. Draft version must be finalized before publication. */
public final class ServicePolicyRules {
 public static final String VERSION="draft-v1";
 private ServicePolicyRules(){}
 public static void requireAcceptance(Boolean age,Boolean terms){
  if(!Boolean.TRUE.equals(age)||!Boolean.TRUE.equals(terms))
   throw new ApiException(HttpStatus.BAD_REQUEST,"POLICY_ACCEPTANCE_REQUIRED","만 14세 이상 확인과 이용약관 동의가 필요합니다.");
 }
}