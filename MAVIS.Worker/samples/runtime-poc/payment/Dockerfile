ARG BUILD_IMAGE=maven:3.9.9-eclipse-temurin-21
FROM ${BUILD_IMAGE} AS build
WORKDIR /src
COPY pom.xml ./
COPY src/ ./src/
RUN set -eux; \
    for attempt in 1 2 3 4 5 6; do \
      mvn -B -ntp -DskipTests -Dmaven.wagon.http.retryHandler.count=5 package && exit 0; \
      if [ "$attempt" -eq 6 ]; then exit 1; fi; \
      delay=$((attempt * 10)); \
      echo "Maven build failed; retrying in ${delay} seconds..."; \
      sleep "$delay"; \
    done
FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /src/target/payment-1.0.0.jar app.jar
ENV SERVER_PORT=8080
ENTRYPOINT ["java", "-jar", "app.jar"]
