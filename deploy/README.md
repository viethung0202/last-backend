# Phase 7: NGINX load balancing + k6 load test

NGINX in front of N identical API instances, one PostgreSQL. The API is stateless (JWT auth, no sessions or
in-memory caches), and its two background timers are safe when every instance runs them: the AI worker claims a job
with an atomic `PENDING -> RUNNING` update, and the unpaid-order sweep cancels by status. So instances can be added
or killed freely. Login rate limits are counted in PostgreSQL (`RateLimitHit`), so every instance sees the same
failures; `TRUST_PROXY: 1` makes the per-IP limit use the client address from NGINX's `X-Forwarded-For`. Skipped on
purpose: Redis (nothing to cache or queue yet; AI jobs live in PostgreSQL) and MinIO (images go straight to
Cloudinary, the API only signs the upload). The results below predate the per-request user lookup in
`MerchantAuthGuard` (password-version check on admin requests); storefront reads are unaffected.

```
docker compose -f deploy/docker-compose.yml up -d --build --wait --scale api=3   # http://localhost:8080
API=http://localhost:8080 bash test/load/seed.sh > test/load/seed.json            # one shop, 20 products, published home
bash test/load/run.sh scale | algo | failover                                     # appends to test/load/results.jsonl
docker compose -f deploy/docker-compose.yml down -v                               # stop and drop the test DB
```

- `nginx.conf.template`: `${LB_METHOD}` empty = round robin, `least_conn;` = least connections. `server api:3000 resolve`
  re-reads Docker DNS every 5 s, so `--scale` needs no NGINX restart; `zone` shares balancing state across NGINX workers
  (without it each worker round-robins on its own and short tests hit one instance). A failed instance is skipped for
  10 s (`max_fails=1 fail_timeout=10s`). Every response carries `X-Upstream`, the instance that answered.
- `test/load/shop.js` (k6): a shopper loop of published home page, product list and product detail, with a COD order
  in 10% of iterations, and 0.1 s think time. It is a closed model: 400 virtual users, 45 s per run after a 10 s warm-up.

## Setup (i5-12400: 6 cores, 12 threads; one machine)
Everything shares one machine, so CPUs are pinned. PostgreSQL gets core 0. API instance i gets one thread of core i
(i = 1..3, the other thread left idle). k6 gets core 4 plus CPU 11, and NGINX gets CPU 10. Three things went wrong
before this layout:
- A CPU quota (`cpus: 0.5`) throttled Node in bursts: one instance did 146 req/s with a p99 of 3 s.
- k6 on a single CPU saturated at about 1900 req/s, which looked like "more instances don't help".
- Sending traffic through `localhost:8080` adds the `docker-proxy` hop. k6 now runs inside the compose network.

The browser and editor were still running during the tests, so expect a few % noise between runs.

## Results (`test/load/results.jsonl`, 2026-11-30)

| run | req/s | failed | p50 | p95 | p99 | share per instance |
|---|---|---|---|---|---|---|
| 1 instance, round robin | 1004 | 0 | 333 ms | 634 ms | 1029 ms | 100% |
| 2 instances, round robin | 1663 | 0 | 151 ms | 398 ms | 1543 ms | 50 / 50 |
| 3 instances, round robin | 2077 | 0 | 98 ms | 272 ms | 2303 ms | 33 / 33 / 33 |
| 3 instances, one slowed to 0.2 CPU, round robin | 655 | 5 (0.015%) | 123 ms | 1587 ms | 7107 ms | 45 / 45 / 10 |
| 3 instances, one slowed to 0.2 CPU, least_conn | 1823 | 0 | 120 ms | 698 ms | 991 ms | 46 / 46 / 8 |
| 3 instances, kill one at 15 s, restart at 35 s | 1773 | 9 (0.011%) | 125 ms | 623 ms | 1620 ms | 41 / 41 / 18 |

- **Scaling:** 2 instances give 1.66x and 3 give 2.07x the throughput of one, with every API core at 100% and the DB
  around 60%. Per-instance throughput drops (1000 -> 830 -> 690 req/s). The likely causes are the shared machine (the
  busy sibling threads, NGINX and the kernel network stack) and more DB contention. More instances on more machines
  would need a separate test.
- **Round robin vs least connections:** with identical instances they behave the same, which is why the comparison uses
  one slow instance (a noisy neighbour or a degraded VM). Round robin keeps sending that instance its turn, requests
  queue behind it, and throughput collapses to 655 req/s with a 7 s p99. Least connections sees the open connections
  piling up and routes around the slow instance: 1823 req/s, p99 under 1 s.
- **Failover:** killing an instance mid-test cost 9 requests out of 81,311. All 9 were GETs already in flight on that
  instance and got 502 (connection reset). NGINX did not retry them on another instance even though
  `proxy_next_upstream error` should allow it for GETs. The cause was not investigated. After that, the dead instance
  was skipped. When it restarted, DNS re-resolution brought it back with no NGINX reload (its 18% share matches 25 of
  45 s alive). POST orders are never retried by NGINX (not idempotent), so a client must retry those itself.

## Limits
- One machine: the numbers compare configurations; they are not production capacity.
- NGINX and PostgreSQL are single points of failure: only the API layer is redundant. The fix would be two NGINX
  instances with a floating IP (keepalived) and a managed or replicated PostgreSQL (Supabase in production).
- The k6 model is closed (a fixed set of users), so when the server slows down, the offered load drops too. That is
  why p50 falls as instances are added while throughput rises.

## Domains (routing by hostname)
The same NGINX also serves the apps, chosen by the `Host` header (`nginx.conf.template`):

| Host | Served |
|---|---|
| `api.<ROOT_DOMAIN>`, `localhost`, `nginx` | the API instances (the last two keep the load test working) |
| `admin.<ROOT_DOMAIN>` | admin build (`../../admin/dist`) |
| anything else | storefront build (`../../storefront/dist`); the app looks itself up with `GET /stores/by-host/<host>` |

```
(cd ../admin && VITE_API_URL=http://api.localhost:8080 npx vite build)
(cd ../storefront && VITE_API_URL=http://api.localhost:8080 npx vite build)
docker compose -f deploy/docker-compose.yml up -d --build --wait     # http://admin.localhost:8080, http://<slug>.localhost:8080
```
Browsers resolve `*.localhost` to 127.0.0.1. For a real domain: a wildcard DNS record `*.<ROOT_DOMAIN>` to the server,
`ROOT_DOMAIN`, `PUBLIC_API_URL`, `ADMIN_URL`, `STOREFRONT_URL_TEMPLATE` (and `HTTP_PORT`) in the environment, and
the two builds with `VITE_API_URL=https://api.<ROOT_DOMAIN>`.

Custom domains: the owner adds the hostname in Settings, creates the TXT record shown there
(`_hula-verify.<host>`), clicks Verify, then points a CNAME at the store's `<slug>.<ROOT_DOMAIN>`. Until it is verified
the API does not resolve it, so NGINX can safely send every unknown host to the storefront. Not done: HTTPS. It
needs a wildcard certificate (DNS challenge) and certificates issued on demand for custom domains (Caddy's on-demand
TLS can ask `/stores/by-host/<host>` before issuing).

