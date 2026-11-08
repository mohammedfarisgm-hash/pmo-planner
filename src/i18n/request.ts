import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { prisma } from "@/lib/db/prisma";
import { auth } from "@/lib/auth/auth";
import { LOCALE_COOKIE, chooseLocale, intlTag } from "./config";
import { loadMessages } from "./messages";

/** The language of this request (also used by the root layout for `lang` and `dir`). */
// Once per request: the root layout and the message loader both ask, and each ask would otherwise read the session and the
// user again.
export const requestLocale = cache(async () => {
  const cookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  const session = await auth().catch(() => null);
  const userId = session?.user?.id;
  if (userId) {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { locale: true, organization: { select: { defaultLocale: true } } },
    });
    if (u)
      return chooseLocale({
        signedIn: true,
        userLocale: u.locale,
        orgLocale: u.organization.defaultLocale,
        cookie,
      });
  }
  return chooseLocale({ signedIn: false, cookie });
});

export default getRequestConfig(async () => {
  const locale = await requestLocale();
  // The tag carries Western digits and the Gregorian calendar into every formatter; the messages are chosen by language.
  return { locale: intlTag(locale), messages: await loadMessages(locale) };
});
