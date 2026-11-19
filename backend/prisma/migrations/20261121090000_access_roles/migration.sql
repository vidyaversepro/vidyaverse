-- F3: custom staff roles (docs/roadmap/F3-PERMISSIONS.md). Additive: three new tables.
-- CreateTable
CREATE TABLE "access_roles" (
    "id" VARCHAR(36) NOT NULL,
    "institution_id" VARCHAR(36) NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(500),
    "template" VARCHAR(60),
    "base_role" "InstitutionRole" NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_by_id" VARCHAR(36),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_roles_pkey" PRIMARY KEY ("id"),
    -- Custom roles act as a school admin or a teacher, never as the main admin or a student.
    CONSTRAINT "access_roles_base_role_check" CHECK ("base_role" IN ('school_admin', 'teacher'))
);

-- CreateTable
CREATE TABLE "access_role_permissions" (
    "id" VARCHAR(36) NOT NULL,
    "role_id" VARCHAR(36) NOT NULL,
    "permission" VARCHAR(60) NOT NULL,

    CONSTRAINT "access_role_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_role_assignments" (
    "id" VARCHAR(36) NOT NULL,
    "membership_id" VARCHAR(36) NOT NULL,
    "role_id" VARCHAR(36) NOT NULL,
    "assigned_by_id" VARCHAR(36),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "access_roles_institution_id_idx" ON "access_roles"("institution_id");

-- CreateIndex
CREATE UNIQUE INDEX "access_roles_institution_id_key_key" ON "access_roles"("institution_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "access_role_permissions_role_id_permission_key" ON "access_role_permissions"("role_id", "permission");

-- CreateIndex
CREATE INDEX "access_role_assignments_role_id_idx" ON "access_role_assignments"("role_id");

-- CreateIndex
CREATE UNIQUE INDEX "access_role_assignments_membership_id_role_id_key" ON "access_role_assignments"("membership_id", "role_id");

-- AddForeignKey
ALTER TABLE "access_roles" ADD CONSTRAINT "access_roles_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_role_permissions" ADD CONSTRAINT "access_role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "access_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_role_assignments" ADD CONSTRAINT "access_role_assignments_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "user_institution_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_role_assignments" ADD CONSTRAINT "access_role_assignments_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "access_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
