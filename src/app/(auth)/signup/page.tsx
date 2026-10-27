import Link from "next/link";
import { AuthForm } from "../auth-form";
import { signupAction } from "../actions";

export default function SignupPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">Create your organization</h1>
      <AuthForm
        action={signupAction}
        submitLabel="Create account"
        fields={[
          { name: "organizationName", label: "Organization name" },
          { name: "name", label: "Your name", autoComplete: "name" },
          { name: "email", label: "Work email", type: "email", autoComplete: "email" },
          {
            name: "password",
            label: "Password (min 8 characters)",
            type: "password",
            autoComplete: "new-password",
          },
        ]}
      />
      <p className="text-muted-foreground text-sm">
        Already have an account?{" "}
        <Link href="/login" className="underline">
          Sign in
        </Link>
      </p>
    </main>
  );
}
