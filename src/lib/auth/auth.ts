import NextAuth, { CredentialsSignin, type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import type { Provider } from "next-auth/providers";
import { prisma } from "@/lib/db/prisma";
import { identityForUserId, verifyCredentials } from "@/server/accounts";
import type { OrgRole } from "@/lib/auth/permissions";
import { lockedCode } from "@/lib/auth/login-throttle";
import { LoginLocked, authorizeCredentials } from "@/server/sign-in";

/** The Auth.js error for a refused sign-in: `code` is `locked_<seconds to wait>`. */
class LoginLockedSignin extends CredentialsSignin {
  constructor(retryAfterMs: number) {
    super();
    this.code = lockedCode(retryAfterMs);
  }
}

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      organizationId: string;
      role: OrgRole;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    userId?: string;
    organizationId?: string;
    role?: OrgRole;
  }
}

/**
 * Providers. Credentials always on; Google / Microsoft Entra ID are enabled
 * only when their env vars are present. SSO never creates accounts: a user
 * must already exist (invited by an Org Admin) and the emails must match,
 * because every user belongs to exactly one organization.
 */
const providers: Provider[] = [
  Credentials({
    credentials: { email: {}, password: {} },
    // The one place every password sign-in passes through (the form, and a direct POST to the credentials endpoint), so
    // the rate limit and the lockout live here. Refused BEFORE the password is looked at; the outcome is recorded after.
    async authorize(raw, request) {
      let identity;
      try {
        identity = await authorizeCredentials(raw, request?.headers);
      } catch (e) {
        if (e instanceof LoginLocked) throw new LoginLockedSignin(e.retryAfterMs);
        throw e;
      }
      if (!identity) return null;
      return { id: identity.userId, name: identity.name, email: identity.email };
    },
  }),
];
if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) providers.push(Google);
if (process.env.AUTH_MICROSOFT_ENTRA_ID_ID && process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET) {
  providers.push(MicrosoftEntraID);
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  session: { strategy: "jwt", maxAge: 60 * 60 * 12 },
  pages: { signIn: "/login" },
  trustHost: true,
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider === "credentials") return true;
      const email = user.email?.toLowerCase();
      if (!email) return false;
      const existing = await prisma.user.findUnique({ where: { email } });
      return !!existing; // SSO only for pre-provisioned users
    },
    async jwt({ token, user, account }) {
      // On first sign-in, resolve the app user id (SSO ids differ from ours).
      if (user) {
        const dbUser =
          account?.provider === "credentials"
            ? { id: user.id as string }
            : await prisma.user.findUnique({ where: { email: user.email!.toLowerCase() } });
        token.userId = dbUser?.id;
      }
      // Re-read role/org each time so role changes apply immediately.
      if (token.userId) {
        const identity = await identityForUserId(token.userId);
        if (!identity) return {};
        token.organizationId = identity.organizationId;
        token.role = identity.role;
      }
      return token;
    },
    async session({ session, token }) {
      if (token.userId && token.organizationId && token.role) {
        session.user.id = token.userId;
        session.user.organizationId = token.organizationId;
        session.user.role = token.role;
      }
      return session;
    },
  },
});
