import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { env } from "../config/env.js";
import { requireAuth, requireRoles, requireVerifiedEmail } from "../middleware/auth.js";
import { ApiError, asyncHandler } from "../middleware/error.js";
import { upload } from "../middleware/upload.js";
import { currentSessionYear, generateRegistrationNumber } from "../utils/registration.js";
import { streamSimplePdf } from "../utils/pdf.js";

const router = Router();
router.use(requireAuth, requireRoles("STUDENT"), requireVerifiedEmail);

const profileSchema = z.object({
  fatherName: z.string().min(2).optional(),
  motherName: z.string().min(2).optional(),
  gender: z.string().optional(),
  dateOfBirth: z.string().optional(),
  currentClass: z.literal("X"),
  schoolName: z.string().min(2).optional(),
  educationBoard: z.string().optional(),
  previousPercentage: z.coerce.number().min(0).max(100).optional(),
  rollNumber: z.string().optional(),
  address: z.string().optional(),
  state: z.string().optional(),
  district: z.string().optional(),
  city: z.string().optional(),
  pinCode: z.string().optional(),
});

const ensureApplication = async (userId) =>
  prisma.application.upsert({
    where: { userId },
    update: {},
    create: { userId, sessionYear: currentSessionYear() },
    include: { documents: true, testResults: { include: { test: true } }, results: true, certificates: true },
  });

router.get("/dashboard", asyncHandler(async (req, res) => {
  const application = await ensureApplication(req.user.id);
  const notifications = await prisma.notification.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  res.json({ user: req.user, profile: req.user.profile, application, notifications });
}));

router.put("/profile", asyncHandler(async (req, res) => {
  const data = profileSchema.parse(req.body);
  const profile = await prisma.studentProfile.upsert({
    where: { userId: req.user.id },
    create: { userId: req.user.id, ...data, dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : undefined },
    update: { ...data, dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : undefined },
  });
  await ensureApplication(req.user.id);
  res.json({ profile });
}));

router.get("/application", asyncHandler(async (req, res) => {
  const application = await ensureApplication(req.user.id);
  res.json({ application, profile: req.user.profile });
}));

router.post("/application/draft", asyncHandler(async (req, res) => {
  const application = await ensureApplication(req.user.id);
  if (application.submittedAt) throw new ApiError(409, "Submitted application cannot be edited");
  const profileData = profileSchema.parse(req.body.profile);
  const profile = await prisma.studentProfile.update({
    where: { userId: req.user.id },
    data: { ...profileData, dateOfBirth: profileData.dateOfBirth ? new Date(profileData.dateOfBirth) : undefined },
  });
  res.json({ profile, application });
}));

router.post("/application/submit", asyncHandler(async (req, res) => {
  const application = await ensureApplication(req.user.id);
  if (application.submittedAt) throw new ApiError(409, "Application has already been submitted");
  const profile = await prisma.studentProfile.findUnique({ where: { userId: req.user.id } });
  if (profile?.currentClass !== "X") throw new ApiError(400, "Only Class X students can apply");
  const requiredDocs = ["PASSPORT_PHOTO", "MARKSHEET", "AADHAAR"];
  const uploaded = application.documents.map((doc) => doc.type);
  const missing = requiredDocs.filter((doc) => !uploaded.includes(doc));
  if (missing.length) throw new ApiError(400, `Missing required documents: ${missing.join(", ")}`);

  const registrationNumber = await generateRegistrationNumber(application.sessionYear);
  const submitted = await prisma.application.update({
    where: { id: application.id },
    data: {
      registrationNumber,
      status: "PENDING",
      declarationAccepted: true,
      submittedAt: new Date(),
    },
    include: { documents: true },
  });
  res.json({ application: submitted });
}));

router.post("/documents/:type", upload.single("file"), asyncHandler(async (req, res) => {
  const type = req.params.type;
  if (!["PASSPORT_PHOTO", "SCHOOL_ID", "MARKSHEET", "AADHAAR"].includes(type)) {
    throw new ApiError(400, "Invalid document type");
  }
  if (!req.file) throw new ApiError(400, "File is required");
  const application = await ensureApplication(req.user.id);
  if (application.submittedAt) throw new ApiError(409, "Cannot upload documents after submission");
  const publicUrl = `${env.PUBLIC_UPLOAD_URL}/${req.file.filename}`;
  const document = await prisma.document.upsert({
    where: { applicationId_type: { applicationId: application.id, type } },
    create: {
      applicationId: application.id,
      type,
      fileName: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      storageKey: req.file.path,
      publicUrl,
    },
    update: {
      fileName: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      storageKey: req.file.path,
      publicUrl,
      verification: "PENDING",
      remarks: null,
    },
  });
  res.status(201).json({ document });
}));

router.get("/documents/:kind/pdf", asyncHandler(async (req, res) => {
  const application = await prisma.application.findUnique({
    where: { userId: req.user.id },
    include: { user: { include: { profile: true } }, results: true, certificates: true },
  });
  if (!application) throw new ApiError(404, "Application not found");
  if (req.params.kind === "certificate") {
    const certificate = application.certificates.at(-1);
    if (certificate?.fileUrl) {
      res.redirect(certificate.fileUrl);
      return;
    }
  }
  const profile = application.user.profile || {};
  const titleMap = {
    receipt: "Registration Receipt",
    application: "Application Form",
    "admit-card": "Admit Card",
    "selection-letter": "Selection Letter",
    certificate: "Scholarship Certificate",
  };
  streamSimplePdf(res, titleMap[req.params.kind] || "Utkarsh Document", [
    ["Registration Number", application.registrationNumber],
    ["Student Name", application.user.name],
    ["School", profile.schoolName],
    ["Session", application.sessionYear],
    ["Status", application.status],
    ["Scholarship Amount", `Rs. ${application.scholarshipAmount}`],
  ]);
}));

export default router;
