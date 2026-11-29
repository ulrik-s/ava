"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTRPC } from "@/lib/client/trpc";
import { mileageRateFromFormValue } from "@/lib/shared/mileage-rate";
import { omitUndefined } from "@/lib/shared/omit-undefined";
import { UserForm, type UserFormState } from "../_user-form";

export default function NewUserPage() {
  const router = useRouter();
  const t = useTRPC();
  const queryClient = useQueryClient();

  const [form, setForm] = useState<UserFormState>({
    name: "",
    title: "",
    email: "",
    role: "LAWYER",
    matterNumberPrefix: "",
    hourlyRates: {},
    mileageRate: "",
    password: "",
    confirmPassword: "",
  });
  const [passwordError, setPasswordError] = useState("");

  const createUser = useMutation(t.user.create.mutationOptions({
    onSuccess: () => {
      void queryClient.invalidateQueries(t.user.list.queryFilter());
      router.push("/users");
    },
  }));

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError("");

    if (form.password !== form.confirmPassword) {
      setPasswordError("Lösenorden matchar inte");
      return;
    }

    createUser.mutate({
      name: form.name,
      email: form.email,
      role: form.role,
      title: form.title || undefined,
      matterNumberPrefix: form.matterNumberPrefix || undefined,
      hourlyRates: form.hourlyRates,
      mileageRate: mileageRateFromFormValue(form.mileageRate),
      password: form.password || undefined,
    } as Parameters<typeof createUser.mutate>[0]);
  }

  return (
    <div>
      <div className="mb-6">
        <Link href="/users" className="text-sm text-blue-600 hover:underline">&larr; Tillbaka till användare</Link>
      </div>

      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">Ny användare</h1>

        <UserForm
          form={form}
          setForm={setForm}
          onSubmit={handleSubmit}
          passwordError={passwordError}
          {...omitUndefined({ errorMessage: createUser.error?.message })}
          passwordRequired={true}
          submitLabel="Skapa användare"
          submittingLabel="Sparar..."
          isSubmitting={createUser.isPending}
        />
      </div>
    </div>
  );
}
