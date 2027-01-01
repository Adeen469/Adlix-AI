import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy | Adlix AI",
  description: "How Adlix AI collects, uses, and stores your data.",
  alternates: { canonical: "https://ai.adlix.workers.dev/privacy" },
};

const sections: { heading: string; body: string[] }[] = [
  {
    heading: "Data we collect",
    body: [
      "When you create an account or sign in, we collect your account email address. If you sign in with Google, we also receive your name and profile photo from your Google account.",
      "We store your chat history so your conversations are available to you.",
      "If you use Adlix AI as a guest, we store a guest ID in a cookie and/or your browser local storage. This is used to apply the guest usage limit.",
    ],
  },
  {
    heading: "Why we use this data",
    body: [
      "We use this data to let you log in, to sync and show your chat history, to apply guest usage limits, and to prevent abuse of the service.",
    ],
  },
  {
    heading: "Service providers",
    body: [
      "Adlix AI relies on third-party providers to operate. Cloudflare provides hosting. Supabase provides our database. Google provides sign-in with Google. Gmail is used to send one-time passcode (OTP) and account activation emails.",
      "To generate AI responses, the text of your chat messages is sent to AI model providers, which may include Groq, OpenRouter, and Google Gemini. Only share information in your chats that you are comfortable sending to these providers for processing.",
  ],
  },
  {
    heading: "Storage",
    body: [
      "Chat history for signed-in users is stored with your account. Guest data, such as the guest ID and guest usage information, is stored in your browser.",
    ],
  },
  {
    heading: "Cookies and local storage",
    body: [
      "We use a session cookie to keep you signed in, and a guest ID cookie and/or local storage to apply guest usage limits.",
    ],
  },
  {
    heading: "Deleting your data",
    body: [
      "You can request deletion of your account and associated data by emailing us at the contact address below. Please write from the email address linked to your account so we can verify the request.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
      <Link href="/" className="inline-flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="Adlix AI logo" width={40} height={40} className="h-10 w-10 rounded-xl" />
        <span className="text-xl font-bold tracking-tight">Adlix AI</span>
      </Link>
      <h1 className="mt-10 text-3xl font-bold tracking-tight sm:text-4xl">Privacy Policy</h1>
      <p className="mt-3 text-sm opacity-70">Last updated: January 1, 2027</p>
      <p className="mt-6 leading-7 opacity-90">
        This page explains, in plain language, what data Adlix AI collects, why it is used, and which providers help us run the service.
      </p>
      {sections.map((section) => (
        <section key={section.heading} className="mt-10">
          <h2 className="text-xl font-semibold tracking-tight">{section.heading}</h2>
          {section.body.map((paragraph) => (
            <p key={paragraph} className="mt-3 leading-7 opacity-90">{paragraph}</p>
          ))}
        </section>
      ))}
      <section className="mt-10">
        <h2 className="text-xl font-semibold tracking-tight">Contact</h2>
        <p className="mt-3 leading-7 opacity-90">
          For privacy questions or data deletion requests, contact us at{" "}
          <a href="mailto:mr.adeen946@gmail.com" className="font-medium underline underline-offset-4">mr.adeen946@gmail.com</a>.
        </p>
      </section>
      <footer className="mt-14 border-t border-white/10 pt-6 text-sm opacity-70">
        <Link href="/" className="underline underline-offset-4">Back to Adlix AI</Link>
      </footer>
    </main>
  );
}
