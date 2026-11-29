"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import { useRouteId } from "@/lib/client/demo/use-route-id";
import { labelForUserRole } from "@/lib/client/labels";
import { useTRPC } from "@/lib/client/trpc";
import { mileageRateFromFormValue, mileageRateToFormValue } from "@/lib/shared/mileage-rate";
import { UserForm, type UserFormState } from "../_user-form";

const EMPTY_FORM: UserFormState = {
  name: "", title: "", email: "", role: "LAWYER", matterNumberPrefix: "",
  hourlyRates: {}, mileageRate: "", password: "", confirmPassword: "",
};

/** Datalager + handlers för redigera-användare (utbrutet → komponenten ≤ max-lines/#6). */
function useEditUser(id: string) {
  const router = useRouter();
  const t = useTRPC();
  const queryClient = useQueryClient();
  const user = useQuery(t.user.getById.queryOptions({ id }));

  const [form, setForm] = useState<UserFormState>(EMPTY_FORM);
  const [passwordError, setPasswordError] = useState("");
  const [initialized, setInitialized] = useState(false);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (user.data && !initialized) {
      setForm({
        name: user.data.name,
        title: user.data.title ?? "",
        email: user.data.email,
        role: user.data.role,
        matterNumberPrefix: (user.data as { matterNumberPrefix?: string | null }).matterNumberPrefix ?? "",
        hourlyRates: user.data.hourlyRates,
        mileageRate: mileageRateToFormValue(user.data.mileageRate),
        password: "",
        confirmPassword: "",
      });
      setInitialized(true);
    }
  }, [user.data, initialized]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const updateUser = useMutation(t.user.update.mutationOptions({
    onSuccess: () => {
      void queryClient.invalidateQueries(t.user.list.queryFilter());
      void queryClient.invalidateQueries(t.user.getById.queryFilter({ id }));
      router.push("/users");
    },
  }));

  const deleteUser = useMutation(t.user.delete.mutationOptions({
    onSuccess: () => {
      void queryClient.invalidateQueries(t.user.list.queryFilter());
      router.push("/users");
    },
  }));

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError("");
    if (form.password && form.password !== form.confirmPassword) {
      setPasswordError("Lösenorden matchar inte");
      return;
    }
    updateUser.mutate({
      id,
      name: form.name,
      email: form.email,
      role: form.role,
      title: form.title || undefined,
      matterNumberPrefix: form.matterNumberPrefix || null,
      // Hela kartan i öre (som tidsposterna); ett tömt fält följer byråns pris igen.
      hourlyRates: form.hourlyRates,
      mileageRate: mileageRateFromFormValue(form.mileageRate),
      password: form.password || undefined,
    } as Parameters<typeof updateUser.mutate>[0]);
  }

  function handleDelete() {
    if (!confirm("Är du säker på att du vill ta bort denna användare?")) return;
    deleteUser.mutate({ id });
  }

  return { user, form, setForm, passwordError, handleSubmit, handleDelete, updateUser, deleteUser };
}

export default function EditUserClient({ id: paramId }: { id: string }) {
  // Static export serverar __shell__ för okända id:n → läs riktiga id:t
  // ur URL:en (faller tillbaka till build-time-param i server-mode).
  const id = useRouteId() ?? paramId;
  const { user, form, setForm, passwordError, handleSubmit, handleDelete, updateUser, deleteUser } = useEditUser(id);

  if (user.isLoading) return <p className="text-gray-500">Laddar...</p>;
  if (user.error) return <p className="text-red-600">Fel: {user.error.message}</p>;
  if (!user.data) return null;

  return (
    <div>
      <div className="mb-6">
        <Link href="/users" className="text-sm text-blue-600 hover:underline">&larr; Tillbaka till användare</Link>
      </div>

      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold text-gray-900">Redigera användare</h1>
          <span className="inline-flex items-center rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
            {labelForUserRole(user.data.role)}
          </span>
        </div>

        <UserForm
          form={form}
          setForm={setForm}
          onSubmit={handleSubmit}
          passwordError={passwordError}
          errorMessage={updateUser.error?.message}
          passwordRequired={false}
          passwordPlaceholder="Lämna tomt för att behålla nuvarande"
          submitLabel="Spara"
          submittingLabel="Sparar..."
          isSubmitting={updateUser.isPending}
          extraActions={
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleteUser.isPending}
              className="px-4 py-2 border border-red-300 text-red-600 text-sm font-medium rounded-lg hover:bg-red-50 disabled:opacity-50"
            >
              {deleteUser.isPending ? "Tar bort..." : "Ta bort"}
            </button>
          }
        />
      </div>
    </div>
  );
}
