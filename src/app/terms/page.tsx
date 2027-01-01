import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Use | Adlix AI",
  description: "The rules for using Adlix AI.",
  alternates: { canonical: "https://ai.adlix.workers.dev/terms" },
};

const sections: { heading: string; body: string[] }[] = [
  {
    heading: "Using Adlix AI",
    body: [
      "Adlix AI is an AI chat service. By using it, you agree to these terms. Please use the service lawfully and respectfully, and do not use it to harm others or to break the law.",
    ],
  },
  {
    heading: "Your account",
    body: [
      "You are responsible for your account and for activity that happens under it. Keep your login details private, and let us know if you believe someone else is using your account without permission.",
    ],
  },
  {
    heading: "Guest use and limits",
    body: [
      "Guests may use Adlix AI with limited usage. Usage limits may apply to guest and signed-in use, and those limits may change over time.",
    ],
  },
  {
    heading: "Misuse",
    body: [
      "Do not misuse the service. This includes trying to bypass usage limits, disrupting or overloading the service, attempting to access accounts or data that are not yours, or using Adlix AI for spam, fraud, or other abusive activity. We may restrict or stop access for misuse.",
    ],
  },
  {
    heading: "AI responses",
    body: [
      "AI responses can be wrong, incomplete, or out of date. Always check important information yourself before relying on it, especially for medical, legal, financial, or safety decisions.",
    ],
  },
  {
    heading: "Changes to the service",
    body: [
      "Adlix AI may change, pause, or stop at any time, and features or limits may be added, changed, or removed. We do not promise that the service will always be available or error-free.",
    ],
  },
];

export default function TermsPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
      <Link href="/" className="inline-flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="Adlix AI logo" width={40} height={40} className="h-10 w-10 rounded-xl" />
        <span className="text-xl font-bold tracking-tight">Adlix AI</span>
      </Link>
      <h1 className="mt-10 text-3xl font-bold tracking-tight sm:text-4xl">Terms of Use</h1>
      <p className="mt-3 text-sm opacity-70">Last updated: January 1, 2027</p>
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
          For questions about these terms, contact us at{" "}
          <a href="mailto:mr.adeen946@gmail.com" className="font-medium underline underline-offset-4">mr.adeen946@gmail.com</a>.
        </p>
      </section>
      <footer className="mt-14 border-t border-white/10 pt-6 text-sm opacity-70">
        <Link href="/privacy" className="underline underline-offset-4">Privacy Policy</Link>
        <span className="mx-2">·</span>
        <Link href="/" className="underline underline-offset-4">Back to Adlix AI</Link>
      </footer>
    </main>
  );
}
