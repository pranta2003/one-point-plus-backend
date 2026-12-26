import dotenv from "dotenv";
dotenv.config();

import bcryptjs from "bcryptjs";
import { prisma } from "../db";

async function main() {
  const username = process.env.ADMIN_USERNAME?.trim();
  const password = process.env.ADMIN_PASSWORD;
  const displayName = process.env.ADMIN_DISPLAY_NAME?.trim() || username || "Store Owner";

  if (!username || !password) {
    console.error("Error: ADMIN_USERNAME and ADMIN_PASSWORD environment variables are required.");
    process.exit(1);
  }

  if (password.length < 12) {
    console.error("Error: ADMIN_PASSWORD must be at least 12 characters long.");
    process.exit(1);
  }

  const passwordHash = await bcryptjs.hash(password, 12);

  const admin = await prisma.adminUser.upsert({
    where: { username },
    update: {
      password_hash: passwordHash,
      display_name: displayName,
      is_active: true,
      failed_attempts: 0,
      locked_until: null,
    },
    create: {
      username,
      display_name: displayName,
      password_hash: passwordHash,
      role: "OWNER",
      is_active: true,
    },
    select: {
      id: true,
      username: true,
      display_name: true,
      role: true,
      is_active: true,
    },
  });

  console.log(`Admin user "${admin.username}" (${admin.role}) seeded successfully.`);
}

main()
  .catch((err) => {
    console.error("Failed to seed admin user:", err?.message || err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
