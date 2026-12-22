# Lee by Kart — AWS Deployment Guide

Deploy **Lee by Kart** (Next.js 16 + MongoDB) to AWS using the deployment zip
produced by `deploy/aws/create-deployment-zip.mjs`.

Recommended path for most teams: **EC2 (or Elastic Beanstalk) + MongoDB Atlas +
S3 + Application Load Balancer**.

---

## What you need

| Item | Notes |
| ---- | ----- |
| AWS account | EC2 / EB, optional ALB, S3, Route 53 |
| MongoDB | [MongoDB Atlas](https://www.mongodb.com/atlas) (replica set required for riders/finance transactions) |
| Domain | HTTPS required for auth, payments, and PWA |
| Instance size | **Minimum 4 vCPU / 16 GB RAM** for `pnpm build` (heap is capped at 6 GB). After build, 2 vCPU / 4–8 GB can run the app |
| Node.js | **≥ 22.12.0** (Node **24** LTS recommended; see `.nvmrc`) |
| Package manager | **pnpm 10.24.0** (`packageManager` in `package.json`) |

---

## 1. Create the deployment zip

From the app root (`Storify-main-app` / project root that contains `package.json`):

```bash
node deploy/aws/create-deployment-zip.mjs
```

Output (default):

```text
../lee-by-kart-aws-deploy.zip
```

The zip **excludes** `node_modules`, `.next`, `.git`, local `.env` files, and
credential files. It **includes** source, `pnpm-lock.yaml`, AWS helpers under
`deploy/aws/`, and `.env.example`.

---

## 2. Prepare MongoDB Atlas

1. Create a cluster (M10+ recommended for production).
2. Create a database user and password.
3. Network Access → allow your EC2 / NAT IP (or temporarily `0.0.0.0/0` only
   while testing).
4. Copy the connection string, e.g.:

```text
mongodb+srv://USER:PASS@cluster.xxxxx.mongodb.net/leebykart?retryWrites=true&w=majority
```

Set:

```env
MONGODB_URI=...
MONGODB_DB_NAME=leebykart
```

---

## 3. Deploy on EC2 (recommended)

### 3.1 Launch the instance

1. AMI: **Amazon Linux 2023** or **Ubuntu 24.04**.
2. Instance type: **t3.xlarge** (or larger) for the first build; you can downsize
   later if load is light.
3. Storage: **40 GB+** gp3.
4. Security group:
   - Inbound **22** (your IP) for SSH
   - Inbound **80 / 443** from the internet (or only from an ALB)
   - **Do not** expose port **3000** publicly

### 3.2 Install runtime

**Amazon Linux 2023 / Ubuntu (example):**

```bash
# Node 24 via NodeSource or nvm — then:
sudo corepack enable
sudo corepack prepare pnpm@10.24.0 --activate
node -v   # >= 22.12
pnpm -v   # 10.24.0
```

Upload and unpack the zip:

```bash
mkdir -p ~/lee-by-kart && cd ~/lee-by-kart
unzip ~/lee-by-kart-aws-deploy.zip
```

### 3.3 Configure environment

```bash
cp .env.example .env
nano .env   # or vim
```

**Required production values:**

```env
MONGODB_URI=mongodb+srv://...
MONGODB_DB_NAME=leebykart
NEXT_PUBLIC_APP_URL=https://your-domain.com
NEXT_PUBLIC_APP_NAME=Lee by Kart
BETTER_AUTH_URL=https://your-domain.com
BETTER_AUTH_SECRET=<long-random-secret>
```

Generate a secret:

```bash
openssl rand -base64 48
```

Also configure SMTP, storage (S3), and payment keys as needed. See `.env.example`.

**If the instance sits behind an ALB / nginx**, keep port 3000 private and set
`TRUSTED_PROXIES` when required (see comments in `.env.example`).

### 3.4 Install, build, migrate, start

```bash
pnpm install --frozen-lockfile
# On smaller RAM hosts:
# BUILD_MAX_CPUS=2 pnpm build
pnpm build
pnpm db:migrate   # first deploy / upgrades
# Optional demo data (remove demo accounts before going live):
# pnpm db:seed && pnpm db:seed:users
pnpm create-admin
```

Run with **systemd** (example unit at `deploy/aws/lee-by-kart.service`):

```bash
sudo cp deploy/aws/lee-by-kart.service /etc/systemd/system/
# Edit User=, WorkingDirectory=, and EnvironmentFile= paths
sudo systemctl daemon-reload
sudo systemctl enable --now lee-by-kart
sudo systemctl status lee-by-kart
```

Or with PM2:

```bash
pnpm add -g pm2
pm2 start "pnpm start" --name lee-by-kart
pm2 save
pm2 startup
```

### 3.5 Reverse proxy + HTTPS

Put **nginx** or an **Application Load Balancer** in front of `127.0.0.1:3000`.

Example nginx site: `deploy/aws/nginx-lee-by-kart.conf`.

- Terminate TLS with **ACM** on an ALB, or **Let's Encrypt** on the instance.
- Point DNS (Route 53 or your registrar) at the ALB / Elastic IP.

---

## 4. Elastic Beanstalk (zip upload)

1. Create an EB environment: platform **Docker** (preferred) or **Node.js 22+**.
2. Upload `lee-by-kart-aws-deploy.zip`.
3. For Docker: use `deploy/aws/Dockerfile.eb` as the build/run image (set
   `Dockerrun` / root Dockerfile per EB docs, or rename as needed).
4. Set the same environment variables in **EB Configuration → Software /
   Environment properties** (never bake secrets into the zip).
5. Attach an ALB and ACM certificate; set `NEXT_PUBLIC_APP_URL` and
   `BETTER_AUTH_URL` to the HTTPS hostname.
6. Instance type: at least **t3.xlarge** for builds; or build in CI and deploy a
   prebuilt image (see `deploy/Dockerfile` + your CI).

**Note:** EB’s default Node platform often expects `npm`. This app is pinned to
**pnpm**. Prefer the Docker path (`Dockerfile.eb`) so Corepack/pnpm are reliable.

---

## 5. S3 media storage (recommended)

In Admin → Settings → Storage (or via env):

- Create an S3 bucket in your region
- IAM user / role with `s3:PutObject`, `GetObject`, `DeleteObject`
- Configure CORS for your storefront origin
- Set the AWS keys / bucket in settings or env (see `.env.example` storage block)

---

## 6. Cron / background jobs

Lee by Kart expects authenticated cron hits (see `vercel.json` / `CRON_SECRET`).
On AWS, schedule EventBridge → HTTPS endpoints, or a system crontab:

```bash
# Example — adjust paths and secret
*/15 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://your-domain.com/api/cron/...
```

Copy the exact paths from `vercel.json` / app cron routes.

---

## 7. First-login checklist

1. Open `https://your-domain.com`
2. Sign in with the admin you created (`pnpm create-admin`)
3. **Admin → Settings → General** — confirm store name **Lee by Kart**
4. Change or delete any seed/demo accounts
5. Configure payments, email, shipping, and the seller network (`/network`) as needed
6. Set `MONGODB_AUTO_INDEX=false` after the first successful boot (see `.env.example`)

---

## 8. Updating a release

1. Build a new zip: `node deploy/aws/create-deployment-zip.mjs`
2. Upload / unpack over the app directory (keep `.env`)
3. `pnpm install --frozen-lockfile && pnpm build`
4. `pnpm db:migrate` when the release notes require it
5. Restart systemd / PM2 / EB environment

---

## 9. Troubleshooting

| Symptom | Fix |
| ------- | --- |
| Build OOM / killed | Larger instance, or `BUILD_MAX_CPUS=2`, or build in CI and deploy image |
| Auth / cookie errors | `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` must be exact HTTPS origin |
| Mongo connection errors | Atlas IP allow-list; correct URI; replica set for transactions |
| Wrong brand name | Set `NEXT_PUBLIC_APP_NAME=Lee by Kart` and Settings → General store name |
| 502 from nginx/ALB | App not listening on 3000; check `systemctl status` / `pm2 logs` |

---

## Product naming

User-facing product name is **Lee by Kart**. Internal API folders such as
`/api/extraaaz` remain for compatibility; they do not appear as the store brand.
