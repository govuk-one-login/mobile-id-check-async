# API Gateway TLS hardening

## Summary

This change hardens the TLS configuration of the three API Gateway REST APIs in the backend stack and their custom domain names. It:

1. logs the TLS version and cipher suite of every request
2. sets an explicit security policy that accepts only TLS 1.2 and TLS 1.3 on every API endpoint and custom domain
3. disables the default `execute-api` endpoints for the two public APIs, so they can only be reached through their custom domains

The private API keeps its default endpoint, because its consumers call it through that endpoint.

## Background

The backend stack defines three REST APIs (`AWS::Serverless::Api`):

- **Sessions API** (`infra/resources/sessionsApi/api.yaml`): a Regional API serving the public async endpoints. It has the custom domain `sessions.<base DNS>`, is fronted by a CloudFront distribution from the `cf-dist` stack, and the distribution reaches it through the `origin.sessions.<base DNS>` record.
- **Private API** (`infra/resources/privateApi/api.yaml`): a private API reached through VPC endpoints by IPV Core, performance testing and the proxy Lambda. It has no custom domain.
- **Proxy API** (`infra/resources/privateApi/proxy/api.yaml`): a Regional copy of the private API, used to test from outside AWS. It has the custom domain `proxy.<base DNS>` and is only deployed where the `ProxyApiDeployment` condition is true.

### Starting state

- **API endpoints:** none of the three APIs set a `SecurityPolicy`, so API Gateway applied its defaults. The Sessions and Proxy APIs, being Regional, were on `TLS_1_0`, which accepts TLS 1.0, 1.1, 1.2 and 1.3 along with older SHA-1 CBC cipher suites. The Private API was on `TLS_1_2`, the default for private APIs.
- **Custom domains:** both custom domains set `SecurityPolicy: TLS_1_2` explicitly.
- **Default endpoints:** all three APIs could be invoked through their default `https://{api-id}.execute-api.eu-west-2.amazonaws.com` endpoint. For the Sessions and Proxy APIs, that endpoint bypassed the custom domain's TLS policy.
- **Access logs:** the logs didn't record anything about the TLS handshake, so there was no way to see which TLS versions or ciphers clients were using.

## Changes

### 1. Log TLS handshake details

All three APIs' `AccessLogSetting.Format` now include two more fields:

- `"tlsVersion": "$context.tlsVersion"`: the TLS version negotiated between the client and API Gateway.
- `"cipherSuite": "$context.cipherSuite"`: the cipher suite negotiated between the client and API Gateway.

These are the only handshake variables API Gateway provides for REST API access logging. The `$context.identity.clientCert.*` variables are only populated when mutual TLS is enabled, which it isn't on any of these domains, so they weren't added.

With these fields, the team can see which TLS versions and ciphers clients actually negotiate. That shows whether any clients still depend on the protocol versions and ciphers being removed, and lets us check the result after the change.

### 2. First attempt: the legacy `TLS_1_2` policy

The first approach was to set `SecurityPolicy: TLS_1_2` on all three APIs, to match the custom domains.

This deployed successfully for new stacks, but it failed on existing stacks for the Sessions and Proxy APIs. API Gateway doesn't allow an API's security policy to change from `TLS_1_0` to `TLS_1_2`, so this approach was dropped.

### 3. Enhanced security policy on the Regional APIs

The Sessions and Proxy APIs were moved to the enhanced security policy `SecurityPolicy_TLS13_1_2_2021_06`, with `EndpointAccessMode: BASIC`.

- **Why it works:** AWS supports migrating an existing API to an enhanced policy (those beginning `SecurityPolicy_`), and recommends doing it with `BASIC` access mode. This gets around the restriction from step 2.
- **Equivalent to `TLS_1_2`:** `SecurityPolicy_TLS13_1_2_2021_06` accepts TLS 1.3 and TLS 1.2, with the same cipher suites as the legacy `TLS_1_2` policy, so the end result matches what step 2 was aiming for.
- **Why `EndpointAccessMode` is set:** API Gateway requires it for every enhanced policy. `BASIC` keeps the existing request-routing behaviour. It was chosen over `STRICT` for this first change so that the new policy could be rolled out and checked without also changing which requests API Gateway accepts.

### 4. Apply the same policy everywhere

For consistency, the same policy and access mode were applied to the Private API and both custom domains (`SessionsApiDomainName` and `ProxyApiDomainName`).

For these resources, the move from `TLS_1_2` to `SecurityPolicy_TLS13_1_2_2021_06` doesn't change which TLS versions or ciphers are accepted. Its value is that all five TLS terminating points now use the same named policy, which makes them easier to review and to tighten together in future.

`AWS::ApiGateway::DomainName` supports both `SecurityPolicy` and `EndpointAccessMode`, and changing either one updates the domain in place, without replacing it.

### 5. Disable the default endpoints for the Sessions and Proxy APIs

`DisableExecuteApiEndpoint: true` was set on the Sessions and Proxy APIs. Clients must now call them through their custom domains, so the custom domain's security policy and (for Sessions) the CloudFront and WAF set-up can't be bypassed through the raw `execute-api` hostname.

The Private API's default endpoint stays enabled, because it's the Private API's only way in:

- the proxy Lambda calls it through `PRIVATE_API_URL` (`https://${PrivateApi.RestApiId}.execute-api...`)
- the `PrivateApiUrl` stack output exposes it
- the API tests call it through `.env`

The `SessionsApiUrl` and `ProxyApiUrl` outputs, and the API tests, already use the custom domains, so nothing in this repository depends on the endpoints that were disabled.

## End state

- **Sessions API:** `SecurityPolicy_TLS13_1_2_2021_06`, access mode `BASIC`, default endpoint disabled.
- **Sessions custom domain:** `SecurityPolicy_TLS13_1_2_2021_06`, access mode `BASIC`.
- **Private API:** `SecurityPolicy_TLS13_1_2_2021_06`, access mode `BASIC`, default endpoint enabled.
- **Proxy API:** `SecurityPolicy_TLS13_1_2_2021_06`, access mode `BASIC`, default endpoint disabled.
- **Proxy custom domain:** `SecurityPolicy_TLS13_1_2_2021_06`, access mode `BASIC`.
- **All three access logs:** include `tlsVersion` and `cipherSuite`.

## Alternatives considered

- **Legacy `TLS_1_2` policy:** rejected, because API Gateway doesn't allow an existing API to move from `TLS_1_0` to `TLS_1_2` (see step 2).
- **TLS 1.3 only (`SecurityPolicy_TLS13_1_3_2025_09`):** not chosen. It would reject all TLS 1.2 clients, which is a bigger behavioural change than this work intended. Whether it's feasible can be judged from the `tlsVersion` access-log field.
- **`STRICT` access mode:** deferred. `STRICT` rejects requests whose TLS SNI doesn't match the `Host` header, or that arrive from a different endpoint type. It needs checking against the CloudFront origin set-up for the Sessions API and against how each VPC endpoint consumer calls the Private API. AWS recommends migrating to an enhanced policy with `BASIC` first, checking traffic, and then moving to `STRICT`.
- **Disabling the Private API's default endpoint:** rejected, because the Private API has no custom domain and its consumers depend on the default endpoint.

## Impact

- **Clients:** clients that can only negotiate TLS 1.0 or 1.1, or only the removed SHA-1 CBC cipher suites (such as `ECDHE-RSA-AES128-SHA` and `AES128-SHA`), can no longer connect to the Sessions or Proxy APIs. Clients of the Private API and of both custom domains are unaffected, because they were already limited to `TLS_1_2`.
- **Direct callers:** anything calling the Sessions or Proxy APIs through an `execute-api` URL, such as scripts, Postman collections or performance tests, now gets a 403 and must switch to the custom domain.
- **Deployment:** a security policy change takes about 15 minutes to take effect. The API stays callable while its status is `UPDATING`.

## Testing

The infrastructure tests in `tests/infra-tests/application.test.ts` check:

- that each API uses `SecurityPolicy_TLS13_1_2_2021_06` with the expected `EndpointAccessMode`
- that there are exactly two custom domains, and both use the same policy and access mode
- that the Sessions and Proxy APIs have `DisableExecuteApiEndpoint: true`
- that the Private API doesn't set `DisableExecuteApiEndpoint`, so a regression fails the build

Run them with `npm run test:infra`, after regenerating `template.yaml` with `npm run build:infra`.

After deploying, check the result:

1. `aws apigateway get-rest-api --rest-api-id <id>` for each API should report the expected `securityPolicy`, `endpointAccessMode` and `disableExecuteApiEndpoint`.
2. `aws apigateway get-domain-name --domain-name <domain>` for each custom domain should report the expected `securityPolicy` and `endpointAccessMode`.
3. The Sessions and Proxy `execute-api` URLs should return 403, while their custom domains, and the Private API's `execute-api` URL, still respond.
4. The access logs should show `tlsVersion` values of `TLSv1.2` or `TLSv1.3` only.

## Rollback

- **Security policy:** reverting from an enhanced policy to a legacy policy requires `EndpointAccessMode` to be set to `""` at the same time. Because the enhanced policy accepts the same TLS versions and ciphers as `TLS_1_2`, a rollback should normally keep the policy and revert only the other changes.
- **Default endpoints:** `DisableExecuteApiEndpoint` can be set back to `false`, or removed, without interruption.
- **Access log fields:** the two fields can be removed without side effects.

## Open items

- Confirm the origin settings of the CloudFront distribution in the `cf-dist` stack before any move to `STRICT`, in particular whether the viewer's `Host` header is forwarded to the `origin.sessions.<base DNS>` origin.
- Confirm how IPV Core and performance testing call the Private API (private DNS, or VPC endpoint-specific hostnames) before any move to `STRICT`.
- Review the `tlsVersion` access-log data to decide whether a TLS 1.3-only policy is feasible.
