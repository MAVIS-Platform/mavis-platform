package com.mavis.common.config;
import com.mavis.common.exception.*;
import org.springframework.stereotype.Component;
import java.util.*;
import java.util.function.Consumer;
/** Process-local switches and limits; restart restores defaults. No credentials are stored here. */
@Component
public class PlatformRuntimeSettings {
 public record Integration(String id, String name, boolean enabled, int revision) {}
 public record Profile(String id,String name,boolean enabled,int revision,int memoryMiB,double cpus,int timeoutSeconds) {}
 private final Map<String,Integration> integrations=new LinkedHashMap<>();
 private final Map<String,Profile> profiles=new LinkedHashMap<>();
 public PlatformRuntimeSettings(){
  for(var item:List.of(new Integration("github","GitHub Source Provider",true,1),new Integration("gemini-ai","Google Gemini AI Explanation",true,1),new Integration("otel-collector","OpenTelemetry OTLP Collector",true,1)))integrations.put(item.id(),item);
  for(String id:List.of("SPRING_BOOT_DOTNET_COMPOSE_V1","JAVA_SPRING_OTEL_V1","DOTNET8_LINUX_OTEL_V1"))profiles.put(id,new Profile(id,id,true,1,512,0.5,300));
 }
 public synchronized List<Integration> integrations(){return List.copyOf(integrations.values());}
 public synchronized List<Profile> profiles(){return List.copyOf(profiles.values());}
 public synchronized boolean enabled(String id){return integration(id).enabled();}
 private Integration integration(String id){var item=integrations.get(id);if(item==null)throw new BusinessException(ErrorCode.NOT_FOUND,"INTEGRATION_NOT_FOUND","Integration not found");return item;}
 public synchronized Profile profile(String id){var p=profiles.get(id);if(p==null)throw new BusinessException(ErrorCode.NOT_FOUND,"RUNTIME_PROFILE_NOT_FOUND","Unknown execution profile");return p;}
 public void requireIntegration(String id){if(!enabled(id))throw new BusinessException(ErrorCode.FORBIDDEN,"Integration is disabled");}
 public Profile requireProfile(String id){var p=profile(id);if(!p.enabled())throw new BusinessException(ErrorCode.FORBIDDEN,"Execution profile is disabled");return p;}
 public synchronized Integration updateIntegration(String id,boolean enabled,int expected,Consumer<Integration> audit){var old=integration(id);if(old.revision()!=expected)throw new BusinessException(ErrorCode.CONFLICT,"INTEGRATION_CONFLICT","Integration revision conflict");var next=new Integration(id,old.name(),enabled,expected+1);audit.accept(next);integrations.put(id,next);return next;}
 public synchronized Profile updateProfile(String id,boolean enabled,int expected,Integer memory,Double cpus,Integer timeout,Consumer<Profile> audit){
  var old=profile(id);if(old.revision()!=expected)throw new BusinessException(ErrorCode.CONFLICT,"RUNTIME_PROFILE_CONFLICT","Runtime profile revision conflict");
  int m=memory==null?old.memoryMiB():memory,t=timeout==null?old.timeoutSeconds():timeout;double c=cpus==null?old.cpus():cpus;
  Map<String,String> fieldErrors=new LinkedHashMap<>();
  if(m<64||m>2048)fieldErrors.put("memoryMiB","Memory limit must be between 64 and 2048 MiB.");
  if(!Double.isFinite(c)||c<=0||c>4)fieldErrors.put("cpus","CPU limit must be between 0.01 and 4 cores.");
  if(t<1||t>300)fieldErrors.put("timeoutSeconds","Timeout must be between 1 and 300 seconds.");
  if(!fieldErrors.isEmpty())throw new BusinessException(ErrorCode.BAD_REQUEST,"RUNTIME_PROFILE_BOUNDS_INVALID","Runner limits outside supported range").withFieldErrors(fieldErrors);
  var next=new Profile(id,old.name(),enabled,expected+1,m,c,t);audit.accept(next);profiles.put(id,next);return next;
 }
}
