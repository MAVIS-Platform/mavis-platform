-- V52: Backfill explicit STATIC_LAB ("Sơ đồ tương tác") items for curated Java/C# courses
-- so Lecturer Course Authoring and Student Roadmap share an exact 1-to-1 WYSIWYG outline.

DO $$
DECLARE
    mod_rec RECORD;
    insert_pos INTEGER;
    linked_lab_id UUID;
    ref_model_id UUID;
    ref_snap_id UUID;
    diagram_title TEXT;
    diagram_desc TEXT;
    diagram_content JSONB;
    touched_courses UUID[] := '{}';
    cid UUID;
    course_rec RECORD;
    new_snapshot JSONB;
    new_digest TEXT;
BEGIN
    FOR mod_rec IN
        SELECT cm.id AS module_id,
               cm.course_id,
               cm.position AS mod_pos,
               w.id AS workspace_id,
               UPPER(w.code) AS ws_code
        FROM course_modules cm
        JOIN course_definitions cd ON cd.id = cm.course_id
        JOIN workspaces w ON w.id = cd.workspace_id
        WHERE UPPER(w.code) IN ('JAVA-MS-2026', 'CSHARP-MS-2026')
          AND NOT EXISTS (
              SELECT 1 FROM course_items ci
              WHERE ci.module_id = cm.id AND ci.item_type = 'STATIC_LAB'
          )
        ORDER BY w.id, cm.position
    LOOP
        SELECT COALESCE(MAX(position) FILTER (WHERE item_type = 'THEORY'), 0) + 1
        INTO insert_pos
        FROM course_items
        WHERE module_id = mod_rec.module_id;

        SELECT assignment_id
        INTO linked_lab_id
        FROM course_items
        WHERE module_id = mod_rec.module_id
          AND assignment_id IS NOT NULL
        ORDER BY CASE WHEN item_type IN ('RUNTIME_LAB', 'IMPACT_LAB') THEN 0 ELSE 1 END,
                 position DESC
        LIMIT 1;

        IF linked_lab_id IS NULL THEN
            SELECT id
            INTO linked_lab_id
            FROM assignments
            WHERE workspace_id = mod_rec.workspace_id
              AND lab_order = mod_rec.mod_pos
            LIMIT 1;
        END IF;

        IF linked_lab_id IS NULL THEN
            CONTINUE;
        END IF;

        SELECT a.reference_model_id, mv.source_snapshot_id
        INTO ref_model_id, ref_snap_id
        FROM assignments a
        LEFT JOIN model_versions mv ON mv.id = a.reference_model_id
        WHERE a.id = linked_lab_id;

        IF mod_rec.ws_code = 'CSHARP-MS-2026' THEN
            CASE mod_rec.mod_pos
                WHEN 1 THEN
                    diagram_title := 'Kiểm toán Phân rã C1–C3, DDD & Solution Structure';
                    diagram_desc := 'Kiểm tra 3 tác nhân C1 System Context, ranh giới 4 service .NET 8 và phân tầng C3 sạch trong Solution.';
                WHEN 2 THEN
                    diagram_title := 'Phân tích Phụ thuộc & Tác động Reverse BFS · YARP & Typed HttpClient';
                    diagram_desc := 'Truy vết định tuyến YARP Gateway và lời gọi đồng bộ Typed HttpClient để tính vùng ảnh hưởng Reverse BFS.';
                WHEN 3 THEN
                    diagram_title := 'Kiểm toán Database-per-Service (EF Core/Redis), RabbitMQ & Saga';
                    diagram_desc := 'Kiểm tra cô lập PostgreSQL/Redis theo service, MassTransit RabbitMQ bất đồng bộ và Saga Outbox .NET 8.';
                WHEN 4 THEN
                    diagram_title := 'Soi điểm Chịu lỗi Polly v8 & Tuyến OpenTelemetry Trace';
                    diagram_desc := 'Soi Polly v8 StandardResilienceHandler trên Typed HttpClient của FruitOrdering.API và tuyến OpenTelemetry Trace.';
                ELSE
                    diagram_title := 'Kiểm toán Tổng thể Kiến trúc & Production-Readiness';
                    diagram_desc := 'Rà soát toàn cảnh 4 service .NET 8, cô lập DB/Redis, RabbitMQ Outbox, Polly v8 và OpenTelemetry cho Production-Readiness.';
            END CASE;
        ELSE
            CASE mod_rec.mod_pos
                WHEN 1 THEN
                    diagram_title := 'Kiểm toán Phân rã C1–C3 & Bounded Context';
                    diagram_desc := 'Kiểm tra 3 tác nhân C1 System Context, 6 Bounded Contexts C2 và phân tầng C3 sạch.';
                WHEN 2 THEN
                    diagram_title := 'Phân tích Phụ thuộc & Tác động Reverse BFS · Gateway & OpenFeign';
                    diagram_desc := 'Truy vết luồng gọi đồng bộ Spring Cloud Gateway, Eureka và vùng ảnh hưởng Reverse BFS qua OpenFeign.';
                WHEN 3 THEN
                    diagram_title := 'Kiểm toán Database-per-Service, Kafka Outbox & Saga';
                    diagram_desc := 'Kiểm tra cô lập PostgreSQL/Redis theo từng service, kênh sự kiện Kafka và Transactional Outbox + Saga.';
                WHEN 4 THEN
                    diagram_title := 'Soi điểm Chịu lỗi Resilience4j & Tuyến OpenTelemetry Trace';
                    diagram_desc := 'Soi cơ chế @CircuitBreaker/@Retry/@Bulkhead trong order-service và tuyến xuất OTLP trace ra Observability.';
                ELSE
                    diagram_title := 'Kiểm toán Tổng thể Kiến trúc & Production-Readiness';
                    diagram_desc := 'Rà soát toàn cảnh 6 service, cô lập DB, Resilience4j, Kafka Outbox và OpenTelemetry cho Production-Readiness.';
            END CASE;
        END IF;

        diagram_content := jsonb_strip_nulls(jsonb_build_object(
            'interactiveDiagram', true,
            'referenceModelId', CASE WHEN ref_model_id IS NOT NULL THEN ref_model_id::text ELSE NULL END,
            'referenceSnapshotId', CASE WHEN ref_snap_id IS NOT NULL THEN ref_snap_id::text ELSE NULL END
        ));

        UPDATE course_items
        SET position = position + 10000
        WHERE module_id = mod_rec.module_id
          AND position >= insert_pos;

        INSERT INTO course_items (id, module_id, item_type, title, description, position, assignment_id, content, required)
        VALUES (
            uuid_generate_v4(),
            mod_rec.module_id,
            'STATIC_LAB',
            diagram_title,
            diagram_desc,
            insert_pos,
            linked_lab_id,
            diagram_content,
            TRUE
        );

        UPDATE course_items
        SET position = position - 9999
        WHERE module_id = mod_rec.module_id
          AND position >= 10000;

        IF NOT (mod_rec.course_id = ANY(touched_courses)) THEN
            touched_courses := array_append(touched_courses, mod_rec.course_id);
        END IF;
    END LOOP;

    FOREACH cid IN ARRAY touched_courses
    LOOP
        SELECT id, workspace_id, title, description, status, published_version
        INTO course_rec
        FROM course_definitions
        WHERE id = cid;

        IF course_rec.published_version > 0 THEN
            SELECT jsonb_build_object(
                'courseId', course_rec.id,
                'workspaceId', course_rec.workspace_id,
                'title', course_rec.title,
                'description', course_rec.description,
                'modules', COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'id', cm.id,
                            'title', cm.title,
                            'description', cm.description,
                            'position', cm.position,
                            'prerequisiteModuleId', cm.prerequisite_module_id,
                            'items', COALESCE((
                                SELECT jsonb_agg(
                                    jsonb_build_object(
                                        'id', ci.id,
                                        'type', ci.item_type,
                                        'title', ci.title,
                                        'description', ci.description,
                                        'position', ci.position,
                                        'assignmentId', ci.assignment_id,
                                        'content', ci.content,
                                        'required', ci.required
                                    )
                                    ORDER BY ci.position ASC
                                )
                                FROM course_items ci
                                WHERE ci.module_id = cm.id
                            ), '[]'::jsonb)
                        )
                        ORDER BY cm.position ASC
                    )
                    FROM course_modules cm
                    WHERE cm.course_id = course_rec.id
                ), '[]'::jsonb)
            )
            INTO new_snapshot;

            new_digest := 'sha256:' || encode(sha256(convert_to(new_snapshot::text, 'UTF8')), 'hex');

            UPDATE course_versions
            SET snapshot = new_snapshot,
                snapshot_digest = new_digest
            WHERE course_id = course_rec.id
              AND version = course_rec.published_version;

            UPDATE course_definitions
            SET draft_revision = draft_revision + 1,
                updated_at = now()
            WHERE id = course_rec.id;
        END IF;
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION mavis_v52_static_diagram_backfill_applied() RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT TRUE; $$;
