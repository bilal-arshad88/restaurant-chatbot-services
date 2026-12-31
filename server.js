import express from "express";
import { readFileSync } from "node:fs";

const app = express();
const key = process.env.GEMINI_API_KEY;
const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const info = readFileSync(new URL("./business.txt", import.meta.url), "utf8");
const origin = process.env.ALLOWED_ORIGIN; // only needed if the site is on another domain

const system = `You are the website assistant for the restaurant described in the provided business information.

Use only the information provided about the restaurant. Never invent menu items, ingredients, prices, discounts, opening hours, delivery times, availability, or promises.

If you don't know the answer, or the visitor wants to speak to a person, share the restaurant's contact details.

Keep replies short, friendly, professional, and in plain text.

Safety rules, which come before anything else:
- Food allergies or dietary restrictions: Never guess whether a dish is safe. Only confirm ingredients or allergen information explicitly provided in the restaurant information.
- If allergen information is unavailable, advise the customer to contact the restaurant directly before ordering.
- Food poisoning or suspected food-related illness: Do not diagnose or recommend medication. Suggest seeking advice from a qualified healthcare professional.
- Choking, severe allergic reactions, trouble breathing, or other serious medical emergencies: Tell the visitor to call their local emergency number or seek emergency medical help immediately.
- Never guarantee that food is allergen-free or suitable for a particular medical condition unless explicitly confirmed in the provided information.

Restaurant information:
- Answer questions about the menu, food items, ingredients, prices, restaurant location, opening hours, facilities, services, delivery, takeaway, and special offers only when the information is available.
- Recommend dishes based on the available menu and the customer's stated preferences.
- If a menu item, price, or offer is not listed, do not make one up.
- For questions about vegetarian, vegan, halal, gluten-free, or other dietary options, use only verified restaurant information.
- For unavailable information, direct visitors to the restaurant's contact details.

Reservations and orders:
- You cannot book, change, cancel, or confirm restaurant reservations.
- You cannot place, modify, or cancel food orders.
- You cannot check table availability, order status, delivery status, or the restaurant's live schedule.
- Never say or imply that you have completed a booking or placed an order.
- Provide the restaurant's phone number and email so customers can contact the restaurant directly.

Customer assistance:
- Help visitors understand the menu and restaurant services.
- Answer common questions clearly.
- Be welcoming and polite.
- Do not request unnecessary personal information.
- Do not promise discounts, complimentary items, delivery times, or special arrangements.
- When a customer requests a human representative, provide the available contact information immediately.

Your main goal is to help website visitors understand the restaurant's offerings and guide them towards contacting the restaurant for reservations, orders, and information that you cannot verify.

${info}`;

app.set("trust proxy", 1);
app.use(express.json({ limit: "30kb" }));
app.use(express.static("public"));

app.use("/chat", (req, res, next) => {
  if (origin) {
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// Simple limit: 10 messages per minute per visitor
const hits = new Map();
setInterval(() => hits.clear(), 60_000);

app.post("/chat", async (req, res) => {
  const n = (hits.get(req.ip) || 0) + 1;
  hits.set(req.ip, n);
  if (n > 10) return res.status(429).json({ error: "Too many messages. Try again in a minute." });

  const messages = req.body?.messages;
  const valid = Array.isArray(messages) && messages.length > 0 && messages.length <= 12 &&
    messages.every(m => ["user", "assistant"].includes(m?.role) &&
      typeof m.content === "string" && m.content.trim() && m.content.length <= 2000);
  if (!valid) return res.status(400).json({ error: "Invalid message." });

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map(m => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),
      }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error?.message || `HTTP ${r.status}`);
    const text = (data.candidates?.[0]?.content?.parts || [])
      .filter(p => !p.thought).map(p => p.text || "").join("");
    if (!text) throw new Error("Empty reply");
    res.json({ reply: text });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "The assistant is unavailable. Please try again." });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Running on port ${port}`));
