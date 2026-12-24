# One Point Plus Backend

Production-ready REST API backend for **One Point Plus** built with Node.js, Express, TypeScript, Zod, and Prisma ORM (Neon PostgreSQL).

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your Neon PostgreSQL database URL and Admin API key:
   ```bash
   cp .env.example .env
   ```
3. Generate Prisma client & push schema:
   ```bash
   npx prisma generate
   npx prisma db push
   ```
4. Seed the database (categories, products, posts, settings):
   ```bash
   npm run db:seed
   ```
5. Run development server:
   ```bash
   npm run dev
   ```

## Deployment on Render

- **Build Command:** `npm install && npx prisma generate && npm run build`
- **Start Command:** `npx prisma migrate deploy && npm start`
