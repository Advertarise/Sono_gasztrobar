AI-nak Nem másolható tartalom!
# Sono Gasztrobár – weboldal (Azure Static Web Apps)

A korábbi Wix-es oldal (`pixupbusiness.wixsite.com/sono-gasztrob`) Wix nélkül, Azure Static Web Apps-on.
A tulajdonos a **`/admin`** oldalon maga frissítheti:

- a **heti ajánlatot** (ételek fotóval, leírással, árral, címkékkel),
- a **teljes étlapot** (oldalak képként vagy PDF-ként),
- a **nyitvatartást** és egy **közleményt** az oldal tetején (pl. ünnepi zárva tartás),
- és itt olvashatja a **kapcsolat űrlapon** érkező üzeneteket.

A tulajdonosnak szóló, egyszerű használati útmutató: [docs/TULAJDONOSI-UTMUTATO.md](docs/TULAJDONOSI-UTMUTATO.md).

## Nyilvános oldal GitHub Pages-en (admin nélkül)

Jelenleg az oldal **GitHub Pages**-en fut: <https://advertarise.github.io/Sono_gasztrobar/>.
Ez csak a publikus oldal – nincs admin, nincs API, nincs Azure-költség.

- Minden `main`-re pusholás után a [.github/workflows/github-pages.yml](.github/workflows/github-pages.yml) újraépíti és kiteszi az oldalt (*Actions* fül).
- A build ([scripts/build-pages.mjs](scripts/build-pages.mjs)) a `src/` mappát másolja az admin nélkül, és az útvonalakat a `/Sono_gasztrobar/` alútvonalhoz igazítja (saját domainnél automatikusan a gyökérhez). Ha valamelyik hivatkozott fájl hiányzik, a build hibával leáll.
- **Tartalom frissítése:** a heti ajánlat, az étlap, a nyitvatartás és a közlemény a [src/data/content.json](src/data/content.json) fájlban van, a képek a `src/images/` alatt. Módosítás → commit → push.
- **Kapcsolat űrlap:** szerver híján a látogató levelezőprogramját nyitja meg a kitöltött üzenettel (`info@sonogasztrobar.hu`).
- A régi Wix-címek (`/about`, `/contact`, `/teljes-etlap`) átirányítása és a biztonsági fejlécek csak Azure-on működnek.
- Helyi előnézet: `npm run build:pages`, majd a `_site/` tartalma bármilyen statikus szerverrel (gyökér útvonalon).
- **Egyszeri beállítás:** GitHub repó → *Settings → Pages → Build and deployment → Source: **GitHub Actions***.

Az Azure-os telepítés (admin + API) workflow-ja most csak kézzel indítható (*Actions → Azure Static Web Apps → Run workflow*); visszaállításhoz lásd a fájl elején lévő megjegyzést.

## Felépítés

```
src/                         statikus weboldal (HTML/CSS/JS, nincs build lépés)
  index.html                 főoldal
  etlap/  rolunk/  kapcsolat/  aloldalak
  admin/                     tartalomkezelő felület
  data/content.json          alapértelmezett tartalom (amíg az adminban nem mentettek)
  staticwebapp.config.json   útvonalak, jogosultságok, fejlécek, API futtatókörnyezet (Node 22)
api/                         Azure Functions (Node 22, v4 programozási modell)
  src/functions/             végpontok
  src/lib/                   tárhely, jogosultság, ellenőrzés, e-mail
  test/                      unit tesztek (node --test)
.github/workflows/           automatikus tesztelés + telepítés GitHub Actions-szel
docs/                        tulajdonosi útmutató
```

### API végpontok

| Végpont | Ki hívhatja | Mire való |
| --- | --- | --- |
| `GET /api/content` | bárki | a közzétett tartalom (204, ha még nincs mentés) |
| `GET /api/media/{név}` | bárki | feltöltött kép / PDF |
| `POST /api/contact` | bárki | kapcsolat űrlap |
| `GET /api/manage/me` | bejelentkezett | ki van belépve, szerkeszthet-e |
| `GET, PUT /api/manage/content` | admin | tartalom olvasása / mentése |
| `POST /api/manage/upload` | admin | fájl feltöltése |
| `GET /api/manage/messages`, `DELETE /api/manage/messages/{id}` | admin | üzenetek |

### Hogyan működik

- A publikus oldalak a `/api/content`-ből töltik a heti ajánlatot, az étlapot, a nyitvatartást és a közleményt. Amíg az adminban nem volt mentés, a `src/data/content.json` (a Wix-ről átvett tartalom) látszik.
- Belépés az Azure beépített hitelesítésével (Microsoft- vagy GitHub-fiók). Szerkeszteni csak az `ADMIN_USERS` beállításban felsorolt fiókok tudnak (vagy akik `admin` szerepkört kaptak meghívóval). A jogosultságot minden kérésnél a szerver ellenőrzi.
- A képeket a böngésző feltöltés előtt kicsinyíti (heti ajánlat: max. 1200 px, étlap: max. 2400 px) és újrakódolja, így a fotók helyadatai (GPS) sem kerülnek ki. PDF legfeljebb 15 MB lehet. A szerver a fájl tényleges tartalmát is ellenőrzi (csak JPG/PNG/WebP/PDF).
- Minden mentésről másolat készül (`content/history/`). Ha két helyről szerkesztenek egyszerre, a második mentés nem írja felül az elsőt, hanem figyelmeztet.
- Az admin a nem mentett módosításokat a böngészőben is megőrzi (pl. lejárt belépés vagy bezárt fül esetén), és legközelebb felajánlja a visszaállítást.
- Az adatok egy privát Blob containerben vannak (alapértelmezett név: `sono`):
  `content/content.json`, `content/history/*.json`, `media/*`, `messages/*.json`.

## Telepítés Azure-ra (egyszeri beállítás)

1. **Storage Account létrehozása** – Azure Portal → *Storage accounts* → *Create*.
   Performance: Standard, Redundancy: LRS, régió pl. *West Europe*. Létrehozás után:
   *Security + networking → Access keys* → az egyik **Connection string** kimásolása.
2. **Static Web App létrehozása** – Azure Portal → *Static Web Apps* → *Create*.
   Plan: **Free**, Deployment source: **Other** (a telepítő workflow már a repóban van).
   Létrehozás után: *Overview → Manage deployment token* → a token kimásolása.
3. **GitHub secret** – GitHub repó → *Settings → Secrets and variables → Actions → New repository secret*:
   név `AZURE_STATIC_WEB_APPS_API_TOKEN`, érték: az előző lépés tokenje.
4. **Környezeti változók** – Static Web App → *Settings → Environment variables* (Production):

   | Név | Érték |
   | --- | --- |
   | `STORAGE_CONNECTION_STRING` | az 1. lépés connection stringje |
   | `ADMIN_USERS` | a tulajdonos belépéshez használt e-mail címe (több cím vesszővel elválasztva) |
   | `STORAGE_CONTAINER` | *(nem kötelező)* container neve, alapértelmezés: `sono` |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `CONTACT_NOTIFY_TO` | *(nem kötelező)* e-mail értesítés új üzenetről; `CONTACT_NOTIFY_TO` a címzett. 465-ös portnál `SMTP_SECURE=true`. |

5. **Telepítés** – push a `main` ágra. A GitHub *Actions* fülön látszik a folyamat (unit tesztek, majd telepítés). A cím: Static Web App → *Overview → URL*.
6. **Saját domain** – Static Web App → *Custom domains → Add*. `www` aldomainhez CNAME rekord, gyökérdomainhez TXT-ellenőrzés + ALIAS/A rekord a DNS-szolgáltatónál. A HTTPS-tanúsítványt az Azure intézi.
7. **Ellenőrzés** – `https://<domain>/admin` → belépés a tulajdonos fiókjával → egy próbamódosítás mentése.

**Belépés:** az előre beállított Microsoft-belépés bármilyen Microsoft-fiókkal működik (outlook.com, hotmail, munkahelyi fiók). Ha a tulajdonosnak nincs ilyenje, bármilyen meglévő e-mail címmel (akár Gmail) ingyen létrehozhat egyet a <https://signup.live.com> oldalon. Ha belépés után „Nincs szerkesztési jogosultság” jelenik meg, az ott kiírt fiók-azonosítót kell az `ADMIN_USERS`-be írni.

**Alternatíva az `ADMIN_USERS` helyett:** Static Web App → *Role management → Invite* → szolgáltató, e-mail cím, szerepkör: `admin` → a generált meghívó linket a tulajdonos megnyitja.

## Helyi fejlesztés

Az API-hoz **Node.js 22** és **Azure Functions Core Tools v4** kell (élesben az Azure-on is Node 22 fut).

> Node 26 alatt a Core Tools telepítője hibaüzenet nélkül félbehagyja a kicsomagolást (`extract-zip`), ezért Node 22 alatt telepítsd.

Egyszeri előkészítés:

```bash
nvm install 22 && nvm use 22                           # az alapértelmezett Node-od nem változik
npm i -g azure-functions-core-tools@4                  # kb. 600 MB-ot tölt le, várd meg
npm install                                            # SWA CLI + Azurite + API függőségek
cp api/local.settings.example.json api/local.settings.json
```

Indítás – három külön terminálban, a projekt mappájából:

```bash
npm run storage      # 1. Azurite – helyi Blob tárhely (127.0.0.1:10000)
npm run api          # 2. Azure Functions API (http://localhost:7071)
npm run web          # 3. weboldal + belépés-emulátor: http://localhost:4280
```

Az `npm run api` ([scripts/start-api.mjs](scripts/start-api.mjs)) akkor is megtalálja a Node 22 alá telepített Core Tools-t, ha a terminálban más Node-verzió az aktív, és azzal futtatja az API-t; ha nincs telepítve, kiírja a teendőt.

Helyi belépés: <http://localhost:4280/admin> → *Belépés Microsoft-fiókkal* → az emulátor űrlapján
*Username* = `tulajdonos@example.com` (ez szerepel az `ADMIN_USERS`-ben a `local.settings.json`-ban) → *Login*.

Unit tesztek: `npm test`.

A fejléc és a lábléc minden HTML oldalban szerepel (nincs build lépés) – ha változik, mind az öt oldalon (`index.html`, `etlap/`, `rolunk/`, `kapcsolat/`, `404.html`) frissíteni kell.

## Változások a Wix-es oldalhoz képest

- Kimaradt a Wix reklámsáv, a Wix chat és a sablonból maradt blog („Bloom's Blog”, 3 automatikus bejegyzés).
- A fejléc közösségimédia-ikonjai a Wix-sablonban a Wix saját oldalaira mutattak (`facebook.com/wix`, `instagram.com/wix`) – most a Sono profiljaira mutatnak.
- Magyar menü (Főoldal, Teljes étlap, Rólunk, Kapcsolat); a régi címek (`/about`, `/contact`, `/teljes-etlap`) átirányítanak.
- Kapcsolat űrlap: az üzenetek az adminba érkeznek, kérésre e-mail értesítéssel.
- A heti ajánlat két elírása javítva („parmezánal” → „parmezánnal”, „salátaval” → „salátával”).
- Betűtípusok és képek saját tárhelyről (nincs Google Fonts hívás), képek WebP formátumban.

## Nyitott kérdések a tulajdonossal

- **Végleges domain** (pl. `sonogasztrobar.hu`): ha megvan, kiegészíthető a canonical / `og:url` / sitemap.
- **Adatkezelési tájékoztató**: a kapcsolat űrlap személyes adatot (név, e-mail, telefon) kezel.
- A főoldali vélemény („Anna Kovács”) a Wix-es oldalról származik – érdemes megerősíteni, hogy valódi.
- A nyomtatott étlapokon `www.sono.hu` szerepel – ellenőrizni, hogy ez a helyes cím-e.

## Hibaelhárítás

- **„A tárhely még nincs beállítva”** az adminban → hiányzik a `STORAGE_CONNECTION_STRING`.
- **A weboldal a régi (Wix-es) heti ajánlatot mutatja** → az adminban még nem volt mentés.
- **Korábbi tartalom visszaállítása** → Storage account → *Containers → sono → content/history* → a kívánt fájl letöltése, majd feltöltése `content/content.json` néven, felülírással.
- **Node.js 22 támogatása 2027 áprilisában lejár.** Amint az Azure Static Web Apps támogatja a Node 24-et, frissítsd: `src/staticwebapp.config.json` → `apiRuntime: "node:24"`, valamint a `.nvmrc` és a workflow `node-version` értékét.
- **Lassú első betöltés** – a Free csomagban az API egy ideje nem használt állapotból 1–3 mp alatt „ébred fel”. Az oldal ilyenkor helyőrzőket mutat, a visszatérő látogatóknak pedig a böngésző azonnal megjeleníti a legutóbb letöltött tartalmat.

## Költségek

Static Web Apps **Free** csomag: ingyenes. Storage Account: a tárolt adatmennyiség és a forgalom után fizetendő; egy ilyen méretű oldalnál ez jellemzően havi 1 USD alatt marad.
