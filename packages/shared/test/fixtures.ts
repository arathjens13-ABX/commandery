// Reviewer's real-world export fixtures (docs/reviews/round-1-decks.md), ported from /tmp/r1/fmts.py.
export const FMTS: Record<string, string> = {
  "moxfield": "1 Atraxa, Praetors' Voice (C16) 28 *CMDR*\n1 Sol Ring (CMM) 400\n1 Arcane Signet (CMM) 297 *F*\n1 Command Tower (CMM) 436\n1 Swords to Plowshares (STA) 7 *F*\n1 Lim-Dûl's Vault (ALL) 108\n1 Esika's Chariot (KHM) 168\n1 Delver of Secrets // Insectile Aberration (ISD) 51\n1 Fire // Ice (APC) 128\n",
  "moxfield_sections": "Commander\n1 Atraxa, Praetors' Voice (C16) 28\n\nDeck\n1 Sol Ring (CMM) 400\n1 Arcane Signet (CMM) 297 *F*\n1 Cultivate (C21) 150\n\nSideboard\n1 Lurrus of the Dream-Den (IKO) 226\n\nMaybeboard\n1 Doubling Season (CMR) 291\n",
  "archidekt_headers": "// Commander\n1x Atraxa, Praetors' Voice (c16) 28 [Commander{top}]\n// Ramp\n1x Sol Ring (cmm) 400 [Ramp]\n1x Arcane Signet (cmm) 297 [Ramp]\n1x Cultivate (c21) 150 [Ramp,Maybeboard]\n// Removal\n1x Swords to Plowshares (sta) 7 [Removal]\n// Lands\n1x Command Tower (cmm) 436 [Land]\n",
  "archidekt_catheaders_plain": "Commander (1)\n1 Atraxa, Praetors' Voice\n\nRamp (3)\n1 Sol Ring\n1 Arcane Signet\n1 Cultivate\n\nLands (1)\n1 Command Tower\n",
  "mtgo_dek": "1 Sol Ring\n1 Arcane Signet\n1 Command Tower\n1 Cultivate\n\nSB: 1 Atraxa, Praetors' Voice\n",
  "mtgo_xml": "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Deck xmlns:xsd=\"http://www.w3.org/2001/XMLSchema\">\n  <NetDeckID>0</NetDeckID>\n  <Cards CatID=\"12345\" Quantity=\"1\" Sideboard=\"false\" Name=\"Sol Ring\" />\n  <Cards CatID=\"12346\" Quantity=\"1\" Sideboard=\"false\" Name=\"Arcane Signet\" />\n  <Cards CatID=\"12347\" Quantity=\"1\" Sideboard=\"true\" Name=\"Atraxa, Praetors' Voice\" />\n</Deck>\n",
  "typos_unknown": "1 Atraxa, Praetors' Voice *CMDR*\n1 Sol Rng\n1 Arcane Signet\n1 Totally Fake Card\n1 Sol Ring\n2 Island\n1 Cultivate x\n3x Forest\n1 Swords To Plowshares\n1 command tower\nSol Ring\n1 Rhystic Study (invalid\n",
  "dfc_split": "1 Atraxa, Praetors' Voice *CMDR*\n1 Delver of Secrets / Insectile Aberration\n1 Delver of Secrets\n1 Fire / Ice\n1 Fire\n1 Fire // Ice\n1 Lim-Dul's Vault\n1 Lim-Dûl's Vault\n1 Jötun Grunt\n1 Jotun Grunt\n1 Esika's Chariot\n1 Valki, God of Lies\n1 Bala Ged Recovery\n1 Bala Ged Recovery // Bala Ged Sanctuary\n1 Okaun, Eye of Chaos\n1 Aether Vial\n1 Æther Vial\n1 Ætherflux Reservoir\n",
  "companion": "Companion\n1 Lurrus of the Dream-Den\nCommander\n1 Atraxa, Praetors' Voice\nDeck\n1 Sol Ring\n",
  "companion_line": "1 Atraxa, Praetors' Voice *CMDR*\n1 Lurrus of the Dream-Den *CMP*\n1 Sol Ring\n",
  "partner_marker": "1 Thrasios, Triton Hero *CMDR*\n1 Tymna the Weaver *CMDR*\n1 Sol Ring\n",
  "commander_blankline_moxfield_plain": "1 Atraxa, Praetors' Voice\n\n1 Sol Ring\n1 Arcane Signet\n",
  "tsv_tabbed": "Quantity\tName\tSet\n1\tSol Ring\tCMM\n1\tArcane Signet\tCMM\n",
  "csv": "Count,Name,Edition\n1,\"Sol Ring\",CMM\n1,\"Atraxa, Praetors' Voice\",C16\n",
  "decklist_header_name": "Name: My Cool Deck\nAbout: whatever\n1 Sol Ring\n",
  "dupes_overcount": "1 Sol Ring\n1 Sol Ring\n4 Lightning Bolt\n30 Island\n",
  "cat_no_count_header": "Ramp\n1 Sol Ring\nDraw\n1 Rhystic Study\n"
};
