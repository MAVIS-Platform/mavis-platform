package com.mavis.analyzer.javaanalyzer.visitor;

import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.Node;
import com.github.javaparser.ast.NodeList;
import com.github.javaparser.ast.body.CallableDeclaration;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.FieldDeclaration;
import com.github.javaparser.ast.body.Parameter;
import com.github.javaparser.ast.body.VariableDeclarator;
import com.github.javaparser.ast.expr.AnnotationExpr;
import com.github.javaparser.ast.expr.Expression;
import com.github.javaparser.ast.expr.MemberValuePair;
import com.github.javaparser.ast.expr.MethodCallExpr;
import com.github.javaparser.ast.expr.ObjectCreationExpr;
import com.github.javaparser.ast.visitor.VoidVisitorAdapter;
import com.mavis.analyzer.javaanalyzer.dto.CodeEvidenceDTO;
import lombok.extern.slf4j.Slf4j;

import java.net.URI;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Slf4j
public class HttpClientVisitor extends VoidVisitorAdapter<List<CodeEvidenceDTO>> {

    private static final Set<String> EXCLUSIVE_REST_TEMPLATE_METHODS = Set.of(
            "getForObject", "postForObject", "getForEntity", "postForEntity", "patchForObject"
    );

    private static final Set<String> AMBIGUOUS_REST_TEMPLATE_METHODS = Set.of(
            "exchange", "put", "delete"
    );

    private static final Pattern URL_HOST_PATTERN = Pattern.compile("(?i)(?:https?|lb)://([^:/]+)(?::\\d+)?.*");

    private static final Set<String> IGNORED_HTTP_HOSTS = Set.of(
            "localhost", "127.0.0.1", "0.0.0.0", "example.com", "schema.org", "w3.org"
    );

    protected final String currentFilePath;
    private final Set<String> recordedCallKeys = new HashSet<>();

    public HttpClientVisitor() {
        this(null);
    }

    public HttpClientVisitor(String currentFilePath) {
        this.currentFilePath = currentFilePath;
    }

    private static final List<String> DECLARATIVE_CLIENT_ANNOTATIONS = List.of(
            "FeignClient", "HttpExchange", "GrpcClient", "WebServiceClient", "RegisterRestClient"
    );

    @Override
    public void visit(ClassOrInterfaceDeclaration n, List<CodeEvidenceDTO> arg) {
        // 1. Phân tích Declarative HTTP/RPC Client (@FeignClient, @HttpExchange, @GrpcClient, ...)
        if (n.isInterface()) {
            Optional<AnnotationExpr> clientAnnOpt = DECLARATIVE_CLIENT_ANNOTATIONS.stream()
                    .map(n::getAnnotationByName)
                    .filter(Optional::isPresent)
                    .map(Optional::get)
                    .findFirst();
            boolean hasExchangeMethod = clientAnnOpt.isEmpty() && n.getMethods().stream().anyMatch(m ->
                    m.getAnnotationByName("HttpExchange").isPresent()
                            || m.getAnnotationByName("GetExchange").isPresent()
                            || m.getAnnotationByName("PostExchange").isPresent()
                            || m.getAnnotationByName("PutExchange").isPresent()
                            || m.getAnnotationByName("DeleteExchange").isPresent()
                            || m.getAnnotationByName("PatchExchange").isPresent());

            var feign=n.getAnnotations().stream().filter(a->a.getName().getIdentifier().equals("FeignClient")).findFirst();
            if(feign.isPresent() && arg!=null) arg.add(FeignSourceFacts.client(n,feign.get(),currentFilePath));
            else if (clientAnnOpt.isPresent() || hasExchangeMethod) {
                String targetServiceName = clientAnnOpt.map(this::extractFeignTarget).orElse("");
                if (targetServiceName == null || targetServiceName.isBlank() || targetServiceName.contains("${")) {
                    targetServiceName = deriveTargetFromClientName(n.getNameAsString());
                }

                log.info("Detected declarative client target service: {} in {}", targetServiceName, n.getNameAsString());

                if (arg != null && targetServiceName != null && !targetServiceName.isBlank()) {
                    Integer lineNumber = n.getBegin().map(p -> p.line).orElse(null);
                    String rawSnippet = n.toString();
                    String codeSnippet = rawSnippet.length() > 500 ? rawSnippet.substring(0, 500) : rawSnippet;

                    CodeEvidenceDTO evidence = CodeEvidenceDTO.builder()
                            .elementType("FEIGN_CLIENT")
                            .identifier(targetServiceName)
                            .sourceComponent(n.getNameAsString())
                            .targetComponent(targetServiceName)
                            .filePath(currentFilePath)
                            .lineNumber(lineNumber)
                            .codeSnippet(codeSnippet)
                            .build();
                    arg.add(evidence);
                }
            }
        }

        super.visit(n, arg);
    }

    private String deriveTargetFromClientName(String className) {
        if (className == null || className.isBlank()) return "";
        String stem = className.replaceAll("(?i)(FeignClient|HttpClient|GrpcClient|RestClient|ServiceClient|ApiClient|Client)$", "");
        if (stem.isBlank()) return "";
        String kebab = stem.replaceAll("([a-z0-9])([A-Z])", "$1-$2").toLowerCase().replaceAll("-service$", "");
        return kebab.isBlank() ? "" : kebab + "-service";
    }

    @Override
    public void visit(MethodCallExpr n, List<CodeEvidenceDTO> arg) {
        String methodName = n.getNameAsString();

        // 2. Phân tích lời gọi RestTemplate / WebClient / RestClient
        boolean handledAsSpringHttp = false;
        if (EXCLUSIVE_REST_TEMPLATE_METHODS.contains(methodName)
                || (AMBIGUOUS_REST_TEMPLATE_METHODS.contains(methodName) && isRestTemplateReceiver(n))) {
            handleRestTemplateCall(n, arg);
            handledAsSpringHttp = true;
        } else if ("uri".equals(methodName) && isWebClientOrRestClientCall(n)) {
            // 3. Phân tích lời gọi WebClient .uri(...)
            handleWebClientCall(n, arg);
            handledAsSpringHttp = true;
        }

        if (!handledAsSpringHttp) {
            collectHttpClientUrlEvidences(n.getArguments(), n, arg);
        }

        super.visit(n, arg);
    }

    @Override
    public void visit(ObjectCreationExpr n, List<CodeEvidenceDTO> arg) {
        collectHttpClientUrlEvidences(n.getArguments(), n, arg);
        super.visit(n, arg);
    }

    private void collectHttpClientUrlEvidences(NodeList<Expression> arguments, Node exprNode, List<CodeEvidenceDTO> arg) {
        if (arg == null || arguments == null || arguments.isEmpty()) {
            return;
        }
        String enclosingClass = findEnclosingClassName(exprNode);
        int line = exprNode.getBegin().map(p -> p.line).orElse(1);
        String rawSnippet = exprNode.toString();
        String snippet = rawSnippet.length() > 500 ? rawSnippet.substring(0, 500) : rawSnippet;

        for (Expression param : arguments) {
            if (!param.isStringLiteralExpr()) {
                continue;
            }
            String literal = param.asStringLiteralExpr().getValue().trim();
            Matcher matcher = URL_HOST_PATTERN.matcher(literal);
            if (!matcher.matches()) {
                continue;
            }
            String host = matcher.group(1).trim();
            String lowerHost = host.toLowerCase(Locale.ROOT);
            if (host.isBlank() || host.contains("${") || IGNORED_HTTP_HOSTS.contains(lowerHost)) {
                continue;
            }
            if (!markRecordedCall(line, enclosingClass, lowerHost)) {
                continue;
            }
            arg.add(CodeEvidenceDTO.builder()
                    .elementType("HTTP_CLIENT_CALL")
                    .identifier(host)
                    .sourceComponent(enclosingClass)
                    .targetComponent(host)
                    .filePath(currentFilePath)
                    .lineNumber(line)
                    .codeSnippet(snippet)
                    .build());
        }
    }

    private boolean markRecordedCall(Integer line, String enclosingClass, String host) {
        if (host == null || host.isBlank()) {
            return false;
        }
        int resolvedLine = line != null ? line : 1;
        String fileKey = currentFilePath != null ? currentFilePath : "";
        return recordedCallKeys.add(fileKey + ":" + resolvedLine + ":" + enclosingClass + ":" + host.toLowerCase(Locale.ROOT));
    }

    private boolean isRestTemplateReceiver(MethodCallExpr n) {
        if (n.getScope().isEmpty()) {
            return n.findAncestor(ClassOrInterfaceDeclaration.class)
                    .map(c -> c.getExtendedTypes().stream().anyMatch(t -> isRestTemplateTypeName(t.getNameAsString())))
                    .orElse(false);
        }
        String rawScope = n.getScope().get().toString().trim();
        String lowerScope = rawScope.toLowerCase(Locale.ROOT);
        if (lowerScope.contains("resttemplate") || lowerScope.contains("restoperations")) {
            return true;
        }
        String varName = rawScope.replaceFirst("^this\\.", "");
        if (!varName.matches("[a-zA-Z_$][a-zA-Z0-9_$]*")) {
            return false;
        }
        return hasDeclaredTypeMatching(n, varName, this::isRestTemplateTypeName);
    }

    private boolean isWebClientOrRestClientCall(MethodCallExpr n) {
        if (n.getScope().isPresent()) {
            String lowerScope = n.getScope().get().toString().toLowerCase(Locale.ROOT);
            if (lowerScope.contains("webclient") || lowerScope.contains("restclient")) {
                return true;
            }
        }
        boolean hasImport = n.findAncestor(CompilationUnit.class)
                .map(cu -> cu.getImports().stream().anyMatch(imp -> {
                    String name = imp.getNameAsString();
                    return name.startsWith("org.springframework.web.reactive.function.client")
                            || name.equals("org.springframework.web.client.RestClient")
                            || (imp.isAsterisk() && name.equals("org.springframework.web.client"));
                }))
                .orElse(false);
        if (hasImport) {
            return true;
        }
        return n.findAncestor(ClassOrInterfaceDeclaration.class)
                .map(c -> c.getFields().stream()
                        .flatMap(f -> f.getVariables().stream())
                        .anyMatch(v -> isWebOrRestClientTypeName(v.getTypeAsString())))
                .orElse(false);
    }

    private boolean hasDeclaredTypeMatching(Node context, String varName, java.util.function.Predicate<String> typeMatcher) {
        Optional<CallableDeclaration> callableOpt = context.findAncestor(CallableDeclaration.class);
        if (callableOpt.isPresent()) {
            CallableDeclaration<?> callable = callableOpt.get();
            for (Parameter param : callable.getParameters()) {
                if (varName.equals(param.getNameAsString())) {
                    return typeMatcher.test(param.getTypeAsString());
                }
            }
            for (VariableDeclarator local : callable.findAll(VariableDeclarator.class)) {
                if (varName.equals(local.getNameAsString())) {
                    return typeMatcher.test(local.getTypeAsString());
                }
            }
        }
        Optional<ClassOrInterfaceDeclaration> classOpt = context.findAncestor(ClassOrInterfaceDeclaration.class);
        if (classOpt.isPresent()) {
            for (FieldDeclaration field : classOpt.get().getFields()) {
                for (VariableDeclarator v : field.getVariables()) {
                    if (varName.equals(v.getNameAsString())) {
                        return typeMatcher.test(v.getTypeAsString());
                    }
                }
            }
        }
        return false;
    }

    private boolean isRestTemplateTypeName(String typeName) {
        if (typeName == null) return false;
        String lower = typeName.toLowerCase(Locale.ROOT);
        return lower.contains("resttemplate") || lower.contains("restoperations");
    }

    private boolean isWebOrRestClientTypeName(String typeName) {
        if (typeName == null) return false;
        String lower = typeName.toLowerCase(Locale.ROOT);
        return lower.contains("webclient") || lower.contains("restclient");
    }

    private void handleRestTemplateCall(MethodCallExpr n, List<CodeEvidenceDTO> arg) {
        if (arg == null || n.getArguments().isEmpty()) {
            return;
        }

        Expression urlArg = n.getArgument(0);
        String targetIdentifier = extractTargetFromUrlExpr(urlArg);

        if (targetIdentifier != null && !targetIdentifier.isBlank()) {
            String enclosingClass = findEnclosingClassName(n);
            Integer line = n.getBegin().map(p -> p.line).orElse(null);
            String snippet = n.toString();
            markRecordedCall(line, enclosingClass, targetIdentifier);

            log.info("Detected RestTemplate HTTP call to: {} from class: {}", targetIdentifier, enclosingClass);

            CodeEvidenceDTO evidence = CodeEvidenceDTO.builder()
                    .elementType("REST_TEMPLATE_CALL")
                    .identifier(targetIdentifier)
                    .endpointAlias(urlArg.isStringLiteralExpr() ? com.mavis.analyzer.workerclient.service.impl.ServiceBindingIndex.alias(urlArg.asStringLiteralExpr().asString()) : null)
                    .sourceComponent(enclosingClass)
                    .targetComponent(targetIdentifier)
                    .metadata(urlArg.isStringLiteralExpr() ? java.util.Map.of("requestUrl", urlArg.asStringLiteralExpr().getValue().trim()) : java.util.Map.of())
                    .filePath(currentFilePath)
                    .lineNumber(line)
                    .codeSnippet(snippet.length() > 500 ? snippet.substring(0, 500) : snippet)
                    .build();
            arg.add(evidence);
        }
    }

    private void handleWebClientCall(MethodCallExpr n, List<CodeEvidenceDTO> arg) {
        if (arg == null || n.getArguments().isEmpty()) {
            return;
        }

        Expression urlArg = n.getArgument(0);
        String targetIdentifier = extractTargetFromUrlExpr(urlArg);

        if (targetIdentifier != null && !targetIdentifier.isBlank()) {
            String enclosingClass = findEnclosingClassName(n);
            Integer line = n.getBegin().map(p -> p.line).orElse(null);
            String snippet = n.toString();
            markRecordedCall(line, enclosingClass, targetIdentifier);

            log.info("Detected WebClient HTTP call to: {} from class: {}", targetIdentifier, enclosingClass);

            CodeEvidenceDTO evidence = CodeEvidenceDTO.builder()
                    .elementType("WEB_CLIENT_CALL")
                    .identifier(targetIdentifier)
                    .endpointAlias(urlArg.isStringLiteralExpr() ? com.mavis.analyzer.workerclient.service.impl.ServiceBindingIndex.alias(urlArg.asStringLiteralExpr().asString()) : null)
                    .sourceComponent(enclosingClass)
                    .targetComponent(targetIdentifier)
                    .metadata(urlArg.isStringLiteralExpr() ? java.util.Map.of("requestUrl", urlArg.asStringLiteralExpr().getValue().trim()) : java.util.Map.of())
                    .filePath(currentFilePath)
                    .lineNumber(line)
                    .codeSnippet(snippet.length() > 500 ? snippet.substring(0, 500) : snippet)
                    .build();
            arg.add(evidence);
        }
    }

    private String extractTargetFromUrlExpr(Expression expr) {
        if (expr == null) return null;
        String raw = expr.toString();

        if (expr.isStringLiteralExpr()) {
            String val = expr.asStringLiteralExpr().getValue().trim();
            if (val.isEmpty() || val.startsWith("/")) {
                return null;
            }
            return extractHostFromUrl(val);
        }

        Matcher matcher = URL_HOST_PATTERN.matcher(raw);
        if (matcher.find()) {
            return matcher.group(1).trim();
        }

        // Nếu là biến URL (ví dụ catalogServiceUrl, paymentUrl)
        if (raw.matches("[a-zA-Z0-9_.-]+")) {
            return raw;
        }

        return null;
    }

    private String extractHostFromUrl(String url) {
        if (url == null) return null;
        try {
            Matcher m = URL_HOST_PATTERN.matcher(url);
            if (m.matches()) {
                return m.group(1).trim();
            }
            URI uri = URI.create(url);
            if (uri.getHost() != null) {
                return uri.getHost();
            }
        } catch (Exception ignored) {
        }
        return url;
    }

    private String extractFeignTarget(AnnotationExpr annotation) {
        if (annotation == null) {
            return "";
        }

        String name = null;
        String url = null;

        if (annotation.isSingleMemberAnnotationExpr()) {
            name = extractStringValue(annotation.asSingleMemberAnnotationExpr().getMemberValue());
        } else if (annotation.isNormalAnnotationExpr()) {
            for (MemberValuePair pair : annotation.asNormalAnnotationExpr().getPairs()) {
                String key = pair.getNameAsString();
                if ("name".equals(key) || "value".equals(key)) {
                    name = extractStringValue(pair.getValue());
                } else if ("url".equals(key)) {
                    url = extractStringValue(pair.getValue());
                }
            }
        }

        if (name != null && !name.isBlank()) {
            return name;
        }
        if (url != null && !url.isBlank()) {
            return extractHostFromUrl(url);
        }
        return "";
    }

    private String extractStringValue(Expression expr) {
        if (expr == null) {
            return "";
        }
        if (expr.isStringLiteralExpr()) {
            return expr.asStringLiteralExpr().getValue();
        } else if (expr.isArrayInitializerExpr()) {
            NodeList<Expression> values = expr.asArrayInitializerExpr().getValues();
            if (!values.isEmpty()) {
                return extractStringValue(values.get(0));
            }
        }
        String raw = expr.toString();
        if (raw.startsWith("\"") && raw.endsWith("\"") && raw.length() >= 2) {
            return raw.substring(1, raw.length() - 1);
        }
        return raw;
    }

    private String findEnclosingClassName(Node node) {
        Node current = node;
        while (current != null) {
            if (current instanceof ClassOrInterfaceDeclaration cid) {
                return cid.getNameAsString();
            }
            current = current.getParentNode().orElse(null);
        }
        return "UnknownClass";
    }
}
