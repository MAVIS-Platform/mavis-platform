ARG BUILD_IMAGE=maven:3.9.9-eclipse-temurin-21
FROM ${BUILD_IMAGE} AS build
WORKDIR /src
COPY pom.xml ./
COPY src/ ./src/
RUN --mount=type=cache,target=/root/.m2 \
    set -eux; \
    for mirror in \
      "https://repo.maven.apache.org/maven2" \
      "https://repo1.maven.org/maven2" \
      "https://maven-central.storage-download.googleapis.com/maven2" \
      "https://repo.huaweicloud.com/repository/maven"; do \
      printf '%s\n' \
        "<settings><mirrors><mirror><id>runtime-mirror</id><name>Runtime Maven mirror</name><url>${mirror}</url><mirrorOf>central</mirrorOf></mirror></mirrors></settings>" \
        > /tmp/maven-settings.xml; \
      for attempt in 1 2 3; do \
        mvn -B -ntp -s /tmp/maven-settings.xml -DskipTests -Dmaven.wagon.http.retryHandler.count=5 package && exit 0; \
        delay=$((attempt * 20)); \
        echo "Maven mirror ${mirror} failed; retrying in ${delay} seconds..."; \
        sleep "$delay"; \
      done; \
    done; \
    exit 1
FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /src/target/gateway-1.0.0.jar app.jar
ENV SERVER_PORT=8080
ENTRYPOINT ["java", "-jar", "app.jar"]
