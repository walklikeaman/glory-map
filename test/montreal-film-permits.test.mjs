import assert from "node:assert/strict";
import test from "node:test";

import {
  cleanTitle,
  indexWorks,
  isShootingPermit,
  montrealPlace,
  montrealSubmissions,
  permitToSubmission,
  titleVariants,
  workForProduction,
} from "../app/lib/montreal-film-permits.mjs";

const works = [
  { id: "violin", title: "The Red Violin", kind: "film", year: 1998 },
  { id: "revenge", title: "The Best Revenge", kind: "film", year: 1999 },
  { id: "angel", title: "Angel", kind: "series", year: 1999 },
  { id: "pof-1994", title: "Party of Five", kind: "series", year: 1994 },
  { id: "pof-2020", title: "Party of Five", kind: "series", year: 2020 },
  { id: "fountain", title: "The Fountain", kind: "film", year: 2006 },
];
const index = indexWorks(works);

const production = (overrides = {}) => ({
  NO_ID_PRO: "100",
  TITRE_PRODUCTION: "THE RED VIOLIN",
  ANNEE_PROD: "1997",
  NOM_TYPEPRODUCTION: "Long métrage",
  ...overrides,
});

const permit = (overrides = {}) => ({
  NO_PERMISPUBLIC: 9797,
  NO_ID_PRO: "100",
  TITRE_PRODUCTION: "THE RED VIOLIN",
  ANNULATION: "No",
  TYPE_EMPLACEMENT: "rue",
  EMPLACEMENT: "Jeanne-Mance",
  RUE_DE: "Bernard",
  RUE_A: "St-Viateur",
  NOM_PARC: "",
  RAISON_OCCUPATION: "TOURNAGE",
  NOM_ARROND: "Le Plateau-Mont-Royal",
  LATITUDE: 45.5236,
  LONGITUDE: -73.6032,
  ...overrides,
});

test("the office's notes are not part of the title", () => {
  assert.equal(cleanTitle("CONFESSIONS OF A DANGEROUS MIND-VOIR 10021"), "CONFESSIONS OF A DANGEROUS MIND");
  assert.equal(cleanTitle("BEYOND BORDERS (voir aussi # 10023)"), "BEYOND BORDERS");
  assert.equal(cleanTitle("THE FOUNTAIN (suite de # 14284)"), "THE FOUNTAIN");
  assert.equal(cleanTitle("Teen Spirit (reshoot)"), "Teen Spirit");
});

test("every name a working title may carry is tried", () => {
  assert.deepEqual(titleVariants("REVENGE (The Best Revenge)").sort(), ["REVENGE", "REVENGE (The Best Revenge)", "The Best Revenge"].sort());
  assert.ok(titleVariants("Norbourg / L'Affaire").includes("L'Affaire"));
});

test("only the permit for the shot counts, not the trucks", () => {
  assert.equal(isShootingPermit(permit()), true);
  assert.equal(isShootingPermit(permit({ RAISON_OCCUPATION: "UTILISATION COMME PLATEAU DE TOURNAGE" })), true);
  assert.equal(isShootingPermit(permit({ RAISON_OCCUPATION: "BARRER LA RUE." })), true);
  assert.equal(isShootingPermit(permit({ RAISON_OCCUPATION: "STATIONNEMENT POUR VÉHICULES DE PRODUCTION" })), false);
  assert.equal(isShootingPermit(permit({ RAISON_OCCUPATION: "OBSTRUER UNE CHAUSSÉE." })), false);
  assert.equal(isShootingPermit(permit({ RAISON_OCCUPATION: "TOURNAGE", ANNULATION: "Yes" })), false);
  assert.equal(isShootingPermit(permit({ RAISON_OCCUPATION: "", NOM_PARC: "Parc Mont-Royal" })), true);
});

test("a production is matched by title, kind and year", () => {
  assert.equal(workForProduction(production(), index)?.id, "violin");
  assert.equal(workForProduction(production({ ANNEE_PROD: "1990" }), index), null);
  assert.equal(workForProduction(production({ TITRE_PRODUCTION: "REVENGE (The Best Revenge)", ANNEE_PROD: "1998" }), index)?.id, "revenge");
  assert.equal(workForProduction(production({ NOM_TYPEPRODUCTION: "Message publicitaire" }), index), null);
  // A short film is never a series, and a reboot is not the old show.
  assert.equal(workForProduction(production({ TITRE_PRODUCTION: "ANGEL", ANNEE_PROD: "2001", NOM_TYPEPRODUCTION: "Court métrage" }), index), null);
  assert.equal(workForProduction(production({ TITRE_PRODUCTION: "Party of Five", ANNEE_PROD: "2019", NOM_TYPEPRODUCTION: "Série télévisée" }), index)?.id, "pof-2020");
  assert.equal(workForProduction(production({ TITRE_PRODUCTION: "THE FOUNTAIN (suite de # 14284)", ANNEE_PROD: "2005" }), index)?.id, "fountain");
});

test("the place is the park, or the street with its cross streets", () => {
  assert.deepEqual(montrealPlace(permit()), { name: "Rue Jeanne-Mance", detail: "between Bernard and St-Viateur" });
  assert.deepEqual(montrealPlace(permit({ NOM_PARC: "Parc Mont-Royal" })), { name: "Parc Mont-Royal", detail: null });
  assert.equal(montrealPlace(permit({ EMPLACEMENT: "x".repeat(80) })), null);
});

test("a permit becomes a pending permit record with the city's point", () => {
  const row = permitToSubmission(permit(), works[0], "100-9797", "THE RED VIOLIN (voir aussi # 9)");
  assert.equal(row.place_name, "Rue Jeanne-Mance");
  assert.equal(row.area_hint, "between Bernard and St-Viateur, Le Plateau-Mont-Royal, Montréal");
  assert.equal(row.source_kind, "permit_record");
  assert.equal(row.source_record_id, "montreal:100-9797");
  assert.equal(row.source_title, "Montréal — THE RED VIOLIN");
  assert.equal(row.source_license, "CC BY 4.0");
  assert.equal(row.geocode_reason, "issuing_authority");
  assert.equal("status" in row, false);
  assert.equal(permitToSubmission(permit({ LATITUDE: null }), works[0], "1"), null);
  assert.equal(permitToSubmission(permit({ LATITUDE: 0, LONGITUDE: 0 }), works[0], "1"), null);
});

test("the whole file: shooting permits of our productions, one per place", () => {
  const { submissions, productionsMatched } = montrealSubmissions(
    [
      permit(),
      permit({ NO_PERMISPUBLIC: 9798 }),
      permit({ NO_PERMISPUBLIC: 9799, NOM_PARC: "Parc Mont-Royal" }),
      permit({ NO_PERMISPUBLIC: 9800, RAISON_OCCUPATION: "STATIONNEMENT POUR VÉHICULES DE PRODUCTION", EMPLACEMENT: "Saint-Laurent" }),
      permit({ NO_PERMISPUBLIC: 9801, NO_ID_PRO: "999" }),
    ],
    [production(), production({ NO_ID_PRO: "999", TITRE_PRODUCTION: "Some Ad", NOM_TYPEPRODUCTION: "Message publicitaire" })],
    works,
  );
  assert.equal(productionsMatched, 1);
  assert.deepEqual(submissions.map((row) => row.place_name).sort(), ["Parc Mont-Royal", "Rue Jeanne-Mance"]);
});
