# PC Store API — Raportarea I + II

REST API pentru un magazin de componente PC. **Node.js + Express, PostgreSQL, JWT, Swagger (OpenAPI).**

Raportarea I: autentificare (admin și utilizator), adăugare/editare/ștergere produse (admin), câmpurile cerute pentru produs, răsfoire produse și categorii, căutare.

Raportarea II: filtrare după preț, stoc, model, furnizor și modalitate de livrare cu operatori **ȘI / SAU**; favorite (wishlist); coș de cumpărături cu sumar (produse + livrare − reducere); plasarea comenzii (adresă, card, livrare, cod bonus opțional); istoric comenzi; coduri bonus (admin).

## Pornire rapidă (Windows)

Dublu-click pe **`start.bat`** (sau rulează `.\start.bat` în terminal). La prima rulare:
instalează pachetele, îți cere **parola PostgreSQL** (restul îl completează singur, inclusiv `JWT_SECRET`),
creează baza `pc_store` cu tabelele și datele demo, apoi pornește serverul.
Apoi deschide http://localhost:3000/api-docs. La rulările următoare pornește direct.

Asigură-te doar că serviciul PostgreSQL rulează (dacă ai pgAdmin și te poți conecta la server, rulează).

## Pornire manuală


Cerințe: Node.js 18+ și PostgreSQL 12+ (cel instalat cu pgAdmin; sau `docker compose up -d` pentru un PostgreSQL local).

```bash
npm install
npm run setup               # creează .env (cere parola PostgreSQL, generează JWT_SECRET)
npm run db:setup            # creează baza + tabelele și inserează datele demo
npm run dev                 # sau: npm start
```

- Interfața web (magazinul): http://localhost:3000/
- Swagger UI: http://localhost:3000/api-docs
- Specificația OpenAPI (JSON): http://localhost:3000/api-docs.json
- Health check: http://localhost:3000/health

Conturi create de seed:

| Rol | Email | Parolă |
|---|---|---|
| ADMIN | `admin@pcstore.ro` | `Admin123!` (se pot schimba din `.env`: `ADMIN_EMAIL`, `ADMIN_PASSWORD`) |
| USER | `user@pcstore.ro` | `User1234!` |

Seed-ul adaugă 8 categorii, 4 furnizori (fictivi), 3 metode de livrare și 40 de produse (5 pe categorie, cu specificații diferite pe categorie). Poate fi rulat de mai multe ori fără să dubleze datele.

## Endpoint-uri

| Metodă | Cale | Acces | Descriere |
|---|---|---|---|
| POST | `/auth/register` | public | Utilizator nou (rol `USER`) |
| POST | `/auth/login` | public | Returnează token JWT |
| GET | `/auth/me` | autentificat | Utilizatorul curent |
| GET | `/products?page=0&size=20&sort=price&order=desc` | public | Listă paginată |
| GET | `/products/search?q=ryzen` | public | Căutare în nume și descriere |
| GET | `/products/{id}` | public | Detalii produs |
| POST | `/products` | ADMIN | Adaugă produs |
| PUT | `/products/{id}` | ADMIN | Editează produs (înlocuire completă) |
| DELETE | `/products/{id}` | ADMIN | Șterge produs |
| GET | `/categories` | public | Toate categoriile |
| GET | `/categories/{id}` | public | O categorie |
| GET | `/categories/{id}/products` | public | Produsele categoriei (paginat) |
| POST/PUT/DELETE | `/categories[/{id}]` | ADMIN | CRUD categorii |
| GET, POST/PUT/DELETE | `/suppliers[/{id}]` | public / ADMIN | CRUD furnizori |
| GET, POST/PUT/DELETE | `/delivery-methods[/{id}]` | public / ADMIN | CRUD metode de livrare |
| GET | `/wishlist` | autentificat | Produsele favorite |
| POST / DELETE | `/wishlist` , `/wishlist/{productId}` | autentificat | Adaugă (201, 409 dacă există) / scoate (204) |
| GET | `/cart?deliveryMethodId=2&promoCode=PC20` | autentificat | Coșul + sumarul comenzii (subtotal, reducere, livrare, total) |
| POST | `/cart/items` | autentificat | Adaugă produs `{productId, quantity}` (409 peste stoc) |
| PUT / DELETE | `/cart/items/{productId}` | autentificat | Schimbă cantitatea / scoate linia |
| DELETE | `/cart` | autentificat | Golește coșul |
| POST | `/orders` | autentificat | Plasează comanda din coș (adresă, card, livrare, cod bonus) |
| GET | `/orders`, `/orders/{id}` | autentificat | Istoricul propriu (comenzile altora → 404) |
| GET | `/orders/all` | ADMIN | Toate comenzile (filtru opțional `?status=`) |
| POST | `/orders/{id}/cancel` | autentificat | Anulează comanda proprie, doar cât e în procesare (stocul se readuce, codul bonus se eliberează) |
| PATCH | `/orders/{id}/status` | ADMIN | Schimbă starea: PROCESSING → SHIPPED → DELIVERED (sau CANCELLED din PROCESSING) |
| GET, POST/PUT/DELETE | `/promo-codes[/{id}]` | ADMIN | CRUD coduri bonus |

Autentificare: header `Authorization: Bearer <token>`. Fără token → **401**, rol insuficient → **403**.

Erorile au format uniform:

```json
{ "error": { "status": 400, "message": "Validation failed", "details": [{ "field": "price", "message": "..." }] } }
```

### Câmpurile produsului (cerința proiectului)

| Cerință | Câmp JSON | Observații |
|---|---|---|
| nume | `name` | |
| descriere | `description` | |
| specificații | `specifications` | obiect JSON liber, diferit pe categorie |
| preț | `price` | ≥ 0, 2 zecimale |
| stoc | `stock` | întreg ≥ 0 |
| furnizor | `supplierId` → `supplier` | tabelă separată |
| modalitate de livrare | `deliveryMethodId` → `deliveryMethod` | tabelă separată, are și `cost` (util la Raportarea II) |
| categorie | `categoryId` → `category` | tabelă separată |

Exemplu `POST /products`:

```json
{
  "name": "Procesor AMD Ryzen 5 5600",
  "description": "Procesor 6 nuclee pentru platforma AM4.",
  "specifications": { "socket": "AM4", "nuclee": 6, "threads": 12, "tdp": "65W" },
  "price": 649.99,
  "stock": 15,
  "categoryId": 1,
  "supplierId": 1,
  "deliveryMethodId": 1
}
```

## Interfața web

Pagina `http://localhost:3000/` folosește exact API-ul de mai sus (nu are cod separat pe server):
- oricine: răsfoiește produsele, filtrează pe categorii, caută, sortează, vede detaliile (specificații, furnizor, livrare);
- **Intră în cont / Creează cont** (`/auth/login`, `/auth/register`);
- admin: butoanele **Adaugă produs**, **Editează** și **Șterge** (pe un cont de user nu apar; API-ul răspunde 403 oricum).

Fișierul este `src/public/index.html`.

## Testare cu Swagger

1. Deschide http://localhost:3000/api-docs
2. POST /auth/login cu admin@pcstore.ro / Admin123! și copiază valoarea `token`.
3. Apasă Authorize (lăcățelul), lipește tokenul și confirmă.
4. Testează: creare, editare și ștergere produs ca admin; apoi login ca user@pcstore.ro și încearcă o scriere (răspuns 403); apoi răsfoire pe categorii și căutare.

## Structura proiectului

```
db/schema.sql              schema PostgreSQL (+ wishlist_items, cart_items, orders, order_items, promo_codes)
scripts/init-db.js         creează baza și tabelele
scripts/seed.js            conturi, categorii, furnizori, livrări, produse (date în seedData.js)
src/server.js              pornire server
src/app.js                 Express, Swagger UI, montarea rutelor
src/db.js                  pool pg (PostgreSQL)
src/middleware/            auth (JWT + roluri), validate (Joi), errors
src/routes/                auth, products, categories, suppliers, deliveryMethods, wishlist, cart, orders, promoCodes
src/services/              productService (filtre, paginare, căutare), cartService, pricingService, orderService
src/utils/                 productQuery (validare filtre), money (calcule în bani), httpError
postman/                   colecția Postman cu teste
src/public/index.html      interfața web (HTML + CSS + JS, fără framework), servită la /
src/docs/openapi.yaml      documentația Swagger
```

## Decizii de proiectare

- **Securitate:** parole cu bcrypt; rolul nu se citește niciodată din body la înregistrare (nu te poți face admin singur); același mesaj la email inexistent și parolă greșită; query-uri parametrizate (fără SQL injection); sortarea folosește o listă albă de coloane.
- **PUT** înlocuiește complet produsul (trebuie trimise toate câmpurile).
- **Ștergere cu dependențe:** o categorie, un furnizor sau o metodă de livrare folosite de produse nu pot fi șterse (**409**).
- **Căutare:** cuvintele din `q` trebuie să apară fiecare în nume sau descriere (ex. `q=ryzen 7`); caracterele `%` și `_` sunt tratate literal.
- **Paginare:** `page` pornește de la 0, `size` între 1 și 100; răspunsul are `content`, `page`, `size`, `totalElements`, `totalPages`.

## Raportarea II — cum funcționează

**Filtrare** (pe `/products`, `/products/search`, `/categories/{id}/products`): `minPrice`, `maxPrice`, `inStock=true`, `minStock`, `maxStock`, `model` (text din nume), `supplierId` și `deliveryMethodId` (una sau mai multe valori: `1,3`), plus `operator=and|or`.
`and` (implicit) = produsul trebuie să respecte toate criteriile; `or` = măcar unul. Categoria și căutarea `q` se aplică mereu cu ȘI. Mai multe valori la același criteriu (doi furnizori) înseamnă mereu SAU.
Exemplu: `/products?maxPrice=1000&supplierId=2&operator=or`

**Coș și sumar:** `total = produse − reducere + cost livrare`. Costul livrării vine din metoda aleasă (`deliveryMethodId`). Reducerea se calculează doar pe valoarea produselor.

**Comanda** (`POST /orders`):
```json
{ "shippingAddress": { "fullName": "...", "phone": "0712345678", "street": "...", "city": "...", "county": "...", "postalCode": "010101" },
  "card": { "holderName": "...", "number": "4242 4242 4242 4242", "expiry": "12/30", "cvv": "123" },
  "deliveryMethodId": 1, "promoCode": "WELCOME10" }
```
Cardul se validează (algoritm Luhn, dată neexpirată, CVV), dar **plata este simulată**: se păstrează doar ultimele 4 cifre și numele titularului, niciodată numărul întreg sau CVV. Comanda se face într-o singură tranzacție: se blochează rândurile produselor, se verifică stocul (409 dacă nu ajunge), se scade stocul, se golește coșul. Prețurile și numele se copiază în comandă, deci istoricul rămâne corect chiar dacă produsul se modifică sau se șterge.

**Coduri bonus** (reducere procentuală; condiții: activ, perioadă de valabilitate, număr maxim de utilizări, valoare minimă a comenzii, o singură folosire per utilizator). Create de seed:

| Cod | Efect | Condiții |
|---|---|---|
| `WELCOME10` | 10% | o dată per utilizator |
| `PC20` | 20% | comandă ≥ 3000 lei, max. 100 utilizări |
| `EXPIRED5` | 5% | expirat (arată mesajul de eroare) |

Card de test: `4242 4242 4242 4242`, expirare `12/30`, CVV `123`.

**Interfața:** filtre cu ȘI/SAU în bara laterală, butoane inimă și „Adaugă în coș" pe fiecare produs, pagini `#/favorite`, `#/cos` (sumar + finalizare comandă) și `#/comenzi`.

**Postman:** `postman/PC-Store-API.postman_collection.json` (folderele 7–11 acoperă Raportarea II; are teste automate). Swagger: `/api-docs`.

**Actualizare de la Raportarea I:** `npm install`, apoi `npm run db:setup` (adaugă tabelele noi și codurile bonus, fără să șteargă datele existente).

## Împărțirea pe echipă (din schiță)

- **Persoana A:** `src/routes/auth.js`, `src/middleware/`, CRUD produse (`routes/products.js`), validări.
- **Persoana B:** `categories`, `suppliers`, `delivery-methods`, răsfoire și căutare (`services/productService.js`), date de test.


## Poze pentru produse

- **Fiecare produs are propria poză**, adăugată de admin. Un produs fără poză arată un cadru gol cu textul „Fără poză”.
- **Din interfață:** în formularul produsului (Editează sau Produs nou) alegi un fișier PNG, JPG, WebP, GIF sau AVIF, de maximum 3 MB, și apeși Salvează. „Elimină poza” o scoate.
- **Din Swagger:** `PUT /products/{id}/image` (fișierul se trimite brut în corp; se verifică după conținut) și `DELETE /products/{id}/image`.
  `POST` și `PUT` pe produse acceptă și câmpul opțional `imageUrl` (o cale sau un link `https`).
- Fișierele se salvează în folderul `uploads/` (ignorat de Git) și se servesc la `/uploads/products/...`. Pozele nu ajung deci pe GitHub: fiecare calculator își are propriile poze, la fel ca baza de date.
- **Bază de date veche:** rulează `npm run db:init`, care adaugă coloana `image_url`.
- **Format neacceptat:** formatul real se citește din conținutul fișierului. O poză HEIC de pe telefon sau un BMP, chiar redenumite `.jpg`, sunt respinse cu numele formatului; salvează-le ca JPG sau PNG.
