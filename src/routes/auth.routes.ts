import { Router } from "express";
import { z } from "zod";
import { loginUser, registerUser } from "../services/auth.service";

const router = Router();

const authCredentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

router.post("/register", async (req, res) => {
  const body = authCredentialsSchema.parse(req.body);
  const result = await registerUser({
    email: body.email,
    password: body.password,
    role: "CUSTOMER",
  });
  res.status(201).json(result);
});

router.post("/login", async (req, res) => {
  const body = authCredentialsSchema.parse(req.body);
  const result = await loginUser(body);
  res.status(200).json(result);
});

export default router;
