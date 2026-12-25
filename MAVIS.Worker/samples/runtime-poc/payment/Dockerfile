ARG BUILD_IMAGE=maven:3.9.9-eclipse-temurin-21
FROM ${BUILD_IMAGE} AS build
WORKDIR /src
COPY pom.xml ./
COPY src/ ./src/
RUN set -eux; \
    for attempt in 1 2 3; do \
      mvn -B -ntp -DskipTests -Dmaven.wagon.http.retryHandler.count=10 package && exit 0; \
      delay=$((attempt * 15)); \
      echo "Maven Central request failed; retrying in ${delay} seconds..."; \
      sleep "$delay"; \
    done; \
    printf '%s\n' \
      '<settings><mirrors><mirror><id>central-fallback</id><name>Official Maven Central mirror</name><url>https://repo1.maven.org/maven2</url><mirrorOf>central</mirrorOf></mirror></mirrors></settings>' \
      > /tmp/maven-fallback-settings.xml; \
    for attempt in 1 2 3 4 5; do \
      mvn -B -ntp -s /tmp/maven-fallback-settings.xml -DskipTests -Dmaven.wagon.http.retryHandler.count=10 package && exit 0; \
      if [ "$attempt" -eq 5 ]; then exit 1; fi; \
      delay=$((attempt * 20)); \
      echo "Maven Central mirror request failed; retrying in ${delay} seconds..."; \
      sleep "$delay"; \
    done
FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /src/target/payment-1.0.0.jar app.jar
ENV SERVER_PORT=8080
ENTRYPOINT ["java", "-jar", "app.jar"]
