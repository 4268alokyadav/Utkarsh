// import app from "./src/app.js";
// import { env } from "./src/config/env.js";
// import { prisma } from "./src/config/prisma.js";

// const server = app.listen(env.PORT, () => {
//   console.log(`Utkarsh API running on http://localhost:${env.PORT}`);
// });

// const shutdown = async () => {
//   await prisma.$disconnect();
//   server.close(() => process.exit(0));
// };

// process.on("SIGINT", shutdown);
// process.on("SIGTERM", shutdown);

import express from "express";
import cors from "cors";

const app = express();

// Middleware
app.use(
  cors({
    origin: [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
    ],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Your routes
// app.use("/api/auth", authRoutes);
// app.use("/api/users", userRoutes);

export default app;