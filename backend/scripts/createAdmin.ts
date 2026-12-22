import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { UserModel } from '../src/models/User.ts';

async function main() {
  const uri = process.env.MONGODB_URI;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || 'Platform Admin';

  if (!uri || !email || !password) {
    console.error('MONGODB_URI, ADMIN_EMAIL, and ADMIN_PASSWORD must be set in environment variables.');
    process.exit(1);
  }
  if (password.length < 12) {
    console.error('ADMIN_PASSWORD must be at least 12 characters.');
    process.exit(1);
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);

  const existing = await UserModel.findOne({ email });
  if (existing) {
    console.log('Admin account already exists for configured email.');
  } else {
    const passwordHash = await bcrypt.hash(password, 12);
    await UserModel.create({
      name,
      email,
      passwordHash,
      role: 'admin',
      bio: 'Platform administrator.',
      isActive: true,
    });
    console.log('Admin account created successfully.');
  }

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Failed to create admin');
  process.exit(1);
});
