import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Personvern – mathjul",
};

/**
 * What mathjul stores and why (spec 076 R14). Oda's developer terms (s.4.1) require a
 * published privacy policy for apps that connect to it. Public: it must be readable
 * before anyone logs in.
 */
export default function PersonvernPage() {
  return (
    <main className="max-w-2xl mx-auto px-4 py-10 text-gray-800">
      <h1 className="text-3xl font-bold mb-6">Personvern</h1>

      <p className="mb-6">
        mathjul er en privat app for oppskrifter, ukeplan og handleliste for en liten krets av brukere.
        Her står det hva vi lagrer, og hvordan du får det slettet.
      </p>

      <h2 className="text-xl font-semibold mt-8 mb-2">Det vi lagrer om deg</h2>
      <ul className="list-disc pl-6 space-y-1">
        <li>E-postadressen og navnet fra innloggingen, og kallenavnet du eventuelt velger.</li>
        <li>Oppskrifter du legger inn, og hvilke du har likt.</li>
        <li>Gruppene du er med i, med ukeplan og handleliste.</li>
      </ul>

      <h2 className="text-xl font-semibold mt-8 mb-2">Oda</h2>
      <p className="mb-3">
        Den som opprettet en gruppe kan koble gruppen til en Oda-konto, så handlelisten kan legges i
        handlekurven hos Oda. Når gruppen er koblet til, lagrer vi:
      </p>
      <ul className="list-disc pl-6 space-y-1 mb-3">
        <li>
          Innloggingsnøklene Oda gir oss. De er kryptert, ligger bare på serveren vår og vises aldri i
          nettleseren.
        </li>
        <li>Hvem som koblet til og når.</li>
        <li>Hvilket Oda-produkt gruppen har valgt for hver vare, så det velges automatisk neste gang.</li>
      </ul>
      <p className="mb-3">
        Vi henter produkter, priser og det dere pleier å kjøpe fra Oda når dere bruker handlelisten, men
        lagrer ikke ordrehistorikk eller Odas produktkatalog. Vi kan legge varer i handlekurven, men aldri
        bestille eller betale: det gjør du selv hos Oda.
      </p>
      <p className="mb-3">
        «Koble fra» på gruppesiden sletter alt vi har lagret om Oda-koblingen med en gang, og trekker
        tilbake tilgangen hos Oda. Du kan også trekke tilbake tilgangen under Personvern og sikkerhet på
        din Oda-konto.
      </p>
      <p>mathjul fungerer med Oda, men er ikke laget av eller godkjent av Oda.</p>

      <h2 className="text-xl font-semibold mt-8 mb-2">Sletting</h2>
      <p>
        Ta kontakt med den som administrerer mathjul for å få slettet kontoen din og det som hører til
        den.
      </p>
    </main>
  );
}
