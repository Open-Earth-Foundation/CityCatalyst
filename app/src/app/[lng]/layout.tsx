import "../globals.css";
import type { Metadata } from "next";
import { Providers } from "../providers";
import { openSans, poppins } from "../fonts";
import { dir } from "i18next";
import { languages } from "@/i18n/settings";
import { RuntimeEnvScript } from "@/modules/shared/server";
import { Toaster } from "@/components/ui/toaster";
import SessionAwareClientRootLayout from "@/components/ClientRootLayout/SessionAwareClientRootLayout";
import CookieConsent from "@/components/CookieConsent";
import { use } from "react";
import ChatWrapper from "@/components/ChatWrapper";

// @next-codemod-ignore Cache Components adoption: this segment temporarily allows blocking.
// Remove this opt-out after verifying the segment passes validation without it.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

export const metadata: Metadata = {
  title: {
    default: "CityCatalyst",
    template: "CityCatalyst - %s",
  },
  description: "Make building a climate inventory a breeze",
};

export async function generateStaticParams() {
  return languages.map((lng: string) => ({ lng }));
}

export default function RootLayout(props: {
  children: React.ReactNode;
  params: Promise<{ lng: string }>;
}) {
  const { lng } = use(props.params);

  return (
    <html
      lang={lng}
      dir={dir(lng)}
      suppressHydrationWarning
      className={`${openSans.variable} ${poppins.variable}`}
    >
      <head>
        <link rel="icon" type="image/svg+xml" href="/assets/icon.svg" />
        <link rel="icon" type="image/png" href="/assets/icon.png" />
        <RuntimeEnvScript />
      </head>
      <body className={openSans.className}>
        <Providers>
          <Toaster />
          <SessionAwareClientRootLayout lng={lng}>
            {props.children}
          </SessionAwareClientRootLayout>
          <CookieConsent lng={lng} />
          <ChatWrapper lng={lng} />
        </Providers>
      </body>
    </html>
  );
}
