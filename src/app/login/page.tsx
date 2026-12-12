import { AuthError } from "next-auth"
import { redirect } from "next/navigation"
import { signIn } from "@/lib/auth"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const { error } = await searchParams

  async function login(formData: FormData) {
    "use server"
    try {
      await signIn("credentials", {
        email: formData.get("email"),
        password: formData.get("password"),
        redirectTo: "/",
      })
    } catch (err) {
      if (err instanceof AuthError) redirect("/login?error=1")
      throw err
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-3 text-center">
          <p className="font-heading text-3xl tracking-[0.25em]">GREYOS</p>
          <div className="greyline" />
          <p className="font-heading text-sm italic text-muted-foreground">
            Managed IT, quietly engineered.
          </p>
        </div>
        <Card>
          <CardContent>
            <form action={login} className="space-y-3">
              <Input name="email" type="email" placeholder="Email" required />
              <Input name="password" type="password" placeholder="Password" required />
              {error && <p className="text-sm text-destructive">Invalid email or password.</p>}
              <Button type="submit" className="w-full">
                Sign in
              </Button>
            </form>
          </CardContent>
        </Card>
        <p className="text-center font-mono text-[10px] tracking-widest text-text-dim uppercase">
          Greyline Group
        </p>
      </div>
    </main>
  )
}
