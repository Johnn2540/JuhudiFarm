/**
 * Buying guides (/guides): articles that answer what farmers search before they buy ("which chaff cutter
 * for 5 cows", "petrol or diesel pump"), each linked to the shop's matching categories.
 *
 * Stored as one row in site_settings (key "guides"); until staff save their own, DEFAULT_GUIDES are shown.
 * The body is simple text formatting (see src/server/markdown.ts): "## Heading", "- list item", **bold**,
 * [link text](/c/chaff-cutters).
 */
import { z } from "zod";

export const GUIDES_KEY = "guides";

export const GuideSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(3)
    .max(80)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Web address: small letters, numbers and dashes only, e.g. how-to-choose-a-chaff-cutter"),
  title: z.string().trim().min(5, "Title is too short").max(120),
  /** Shown in Google results under the title (about 150 characters). */
  description: z.string().trim().min(50, "Summary: write at least 50 characters").max(200, "Summary: at most 200 characters"),
  body: z.string().trim().min(100, "The guide is too short").max(30_000),
  /** Category slugs whose products are shown with the guide, and whose pages link to it. */
  categories: z.array(z.string().trim().min(1).max(80)).max(6, "At most 6 categories"),
  published: z.boolean(),
  /** Day of the last change (YYYY-MM-DD), set by the server. */
  updated: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type Guide = z.infer<typeof GuideSchema>;

export const GuidesSchema = z
  .array(GuideSchema)
  .max(60, "At most 60 guides")
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const g of list) {
      if (seen.has(g.slug)) ctx.addIssue({ code: "custom", message: `Two guides use the web address "${g.slug}"` });
      seen.add(g.slug);
    }
  });

const UPDATED = "2026-12-06";

export const DEFAULT_GUIDES: Guide[] = [
  {
    slug: "how-to-choose-a-chaff-cutter",
    title: "How to choose a chaff cutter for your dairy farm",
    description:
      "Electric, petrol or diesel? 2 or 3 blades? How big for your number of cows? A plain guide to buying the right chaff cutter in Kenya.",
    categories: ["chaff-cutters", "feed-choppers"],
    published: true,
    updated: UPDATED,
    body: `A chaff cutter (mashine ya kukata nyasi) chops napier grass, maize stalks, hay and other fodder into short pieces. Cows eat more of chopped fodder and waste less of it, so the same shamba feeds more animals. This guide explains what to look at before you buy one.

## 1. Choose the power source

- **Electric** chaff cutters are the cheapest to run and need the least care. Choose one if you have reliable KPLC power at the place where you cut. Most small electric models run on ordinary single-phase power; the biggest ones may need three-phase, so check before you buy.
- **Petrol** chaff cutters work anywhere, start easily and are light enough to move around the farm. Fuel costs more per hour than electricity, so they suit farms that cut for an hour or two a day.
- **Diesel** chaff cutters are built for long hours and heavy work. They cost more to buy but use less fuel per hour than petrol, which pays off on bigger farms and for people who cut for neighbours.

If your power goes off often, a petrol or diesel model means the cows are never left waiting.

## 2. Match the size to your herd

The engine power (in HP) tells you roughly how much fodder the machine can cut in an hour. As a rough guide:

- **1 to 5 cows:** a small 2 HP to 3 HP machine is usually enough.
- **5 to 15 cows:** look at 5 HP to 7.5 HP.
- **More than 15 cows, or cutting for others:** choose a bigger diesel machine.

Buy for the herd you plan to have in two or three years, not just today. A machine that works at full power every day wears out faster than one with a little to spare.

## 3. Two blades or three?

More blades give shorter, finer pieces from each turn of the flywheel. Three blades suit dairy cows and young stock that need fine chaff; two blades are fine for coarser feed. Many farmers aim for pieces about 1 to 2 cm long.

## 4. Things to check in the showroom

- The blades are easy to remove for sharpening.
- The feeding chute is long enough to keep hands well away from the blades.
- Belts and the flywheel have proper guards.
- Spare blades and belts are available.
- Some models also grind maize or make animal feed. That saves buying a second machine.

## 5. Safety and care

- Push fodder in with a stick or the next bundle, never with your hands.
- Keep children and animals away while it runs.
- Switch off and wait for the flywheel to stop before you clear a blockage.
- Sharpen the blades regularly: blunt blades tear the grass and strain the engine.
- Grease the bearings and check the belt tension every week.

## Still not sure which one?

Tell us how many cows you keep and what fodder you grow, and we will recommend a machine. You can see our [chaff cutters](/c/chaff-cutters) at the showroom in Mlolongo, and pay in full or with Lipa Mdogo Mdogo.`,
  },
  {
    slug: "how-to-choose-a-water-pump",
    title: "Petrol, diesel, electric or solar: how to choose a water pump in Kenya",
    description:
      "Which water pump for irrigation, a borehole or a tank? Pump types, 2 inch vs 3 inch, how high a pump can lift water, and what it costs to run.",
    categories: ["water-pumps", "irrigation"],
    published: true,
    updated: UPDATED,
    body: `The right water pump (pampu ya maji) depends on where your water comes from, how far and how high it must go, and how many hours a day you pump. This guide explains each choice.

## 1. Where is the water?

- **River, dam, pan or shallow well:** a **surface pump** sits on the ground and pulls water up through a suction pipe.
- **Borehole or deep well:** you need a **submersible pump** that goes down into the water.
- **Tank to house or tank to drip lines:** a small electric or solar pump, often with a pressure switch, is usually enough.

A surface pump can only *pull* water up a limited height. In practice, keep the pump no more than about 6 to 7 metres above the water, and less at high altitude. If the water is deeper than that, use a submersible pump.

## 2. Choose the power source

- **Petrol pumps** are light, cheap to buy and easy to carry to the river. They are good for a few hours of irrigation at a time.
- **Diesel pumps** use less fuel per hour and last longer under heavy use. Choose diesel if you pump for many hours a day or irrigate large plots.
- **Electric pumps** are the cheapest to run where you have KPLC power near the water.
- **Solar pumps** have no fuel or electricity bill. They cost more to buy and pump only while the sun is out, so they are often paired with a raised tank that stores water for the evening.

## 3. 2 inch or 3 inch?

The size is the width of the pump's inlet and outlet. A bigger pump moves more water:

- **1 inch to 1.5 inch:** small gardens, filling tanks, household use.
- **2 inch:** the most popular size for small farms, kitchen gardens and filling tanks.
- **3 inch and bigger:** large plots, furrow or flood irrigation, and moving a lot of water quickly.

For **sprinklers**, pressure matters as much as volume. Ask for a **high-pressure pump** so the sprinklers turn properly.

## 4. Head: how high and how far

Every pump has a maximum **head**: the height it can push water. The real lift you need is the height from the water to the highest point, *plus* friction in long pipes. If the field is far uphill, choose a pump with plenty of spare head, and use wider pipes for long runs.

## 5. Don't forget the pipes

- A reinforced **suction pipe** that won't collapse, as short and straight as possible.
- A **foot valve with a strainer** at the end, to keep the pump primed and stop sand and leaves.
- Delivery hose or pipes wide enough for the flow.

Most surface pumps must be filled with water (primed) before they start. Never run a pump dry.

## 6. Care

- Pump clean water: sand and mud wear the impeller quickly.
- Change the engine oil on petrol and diesel pumps as the manual says.
- Drain the pump if it will sit unused, and keep it out of the rain.

## Get advice before you buy

Tell us where your water is, how high and how far it must go, and how much land you irrigate. We will match the pump and pipes. See our [water pumps](/c/water-pumps) and [irrigation equipment](/c/irrigation).`,
  },
  {
    slug: "what-size-generator-do-i-need",
    title: "What size generator do I need? A Kenyan buyer's guide",
    description:
      "How many kVA for your home, shop or farm? Petrol vs diesel, silent generators, automatic switch-over (ATS) and running a generator safely.",
    categories: ["generators", "solar-and-power"],
    published: true,
    updated: UPDATED,
    body: `When KPLC power goes off, a generator keeps lights, fridges, pumps and businesses running. Buying one too small means it trips or struggles; one too big wastes money and fuel. Here is how to choose.

## 1. Add up what you will run

Write down everything you want to run **at the same time** and its power in watts (it is on the label). Then add a margin.

Motors need extra power for a moment when they start: fridges, freezers, water pumps, compressors and welding machines can draw two to three times their normal power when they start. Count that in.

Generators are sold in **kVA**. As a rough rule, **1 kVA gives about 0.8 kW** (800 watts) of usable power.

## 2. Typical sizes

As a rough guide:

- **About 1 kVA:** lights, TV, phone charging, a small radio.
- **2.5 to 3.5 kVA:** a small home with a fridge, lights, TV and a computer.
- **5 to 8 kVA:** a whole house including a water pump, iron or microwave; small shops and salons.
- **10 kVA and above:** bigger homes, offices, schools, workshops and small factories. Large machines may need a **three-phase** generator.

If you are unsure, list your appliances and send them to us; we will work it out with you.

## 3. Petrol or diesel?

- **Petrol** generators cost less to buy and are lighter. They suit occasional use during short outages.
- **Diesel** generators cost more but use less fuel per hour, last longer and handle long hours. Choose diesel for businesses, farms and places with long or frequent outages.

## 4. Useful extras

- **Silent (canopy) generators** are much quieter, better for homes, hotels and neighbours.
- **ATS (automatic transfer switch):** starts the generator and switches over when the power goes off, and back when it returns. Ideal where nobody is around to start it.
- **Electric start** saves pulling a cord.
- **Inverter generators** give very clean power for computers and sensitive electronics.

## 5. Safety first

- **Never run a generator indoors** or in a closed garage. The exhaust contains carbon monoxide, which can kill without any smell.
- Have an electrician fit a **changeover switch**. It stops power flowing back into KPLC lines, which can injure line workers and damage the generator.
- Let the engine cool before refuelling, and store fuel safely.
- Service it on time: oil, air filter and spark plug (petrol) or fuel filter (diesel).

## Solar as a partner

For lights, TV and phones, a **solar backup kit** costs nothing to run and is silent. Many homes use solar for everyday needs and keep a generator for heavy loads.

See our [generators](/c/generators) and [solar and power](/c/solar-and-power) range, or call us with your list of appliances.`,
  },
  {
    slug: "starting-a-posho-mill-business",
    title: "Choosing a posho mill: a guide for farmers and small businesses",
    description:
      "Hammer mill or plate mill? Electric or diesel? What capacity? What to know before you buy a posho mill for your home, farm or milling business in Kenya.",
    categories: ["posho-mills"],
    published: true,
    updated: UPDATED,
    body: `A posho mill (mashine ya kusaga) grinds maize and other grains into flour or animal feed. Many families start a milling business with one, and many farmers use one to make their own feed. This guide covers the main choices.

## 1. What will you mill?

- **Maize flour for people (unga):** you need a mill that gives fine, even flour, with the right screen (sieve).
- **Animal feed:** coarser grinding is fine, and some machines also chop or mix.
- **Rice, millet, sorghum or spices:** check that the mill handles them. Some machines combine a rice huller and a maize mill in one.

## 2. Hammer mill or plate mill?

- **Hammer mills** use fast-spinning hammers that break the grain until it passes through a screen. Change the screen to make the flour finer or coarser. They are fast and good for both flour and feed.
- **Plate (disc) mills** grind grain between two plates. They are simple and give good flour, but the plates wear and need replacing.

## 3. Electric or diesel?

- **Electric** mills are cheaper to run and quieter. Commercial mills often need **three-phase** power, so confirm what is available at your premises before you buy.
- **Diesel** mills work where there is no power or where power is unreliable. They need more maintenance and fuel.

## 4. How much capacity?

Capacity is given in **kilograms per hour**. For home and farm use a small mill is enough. For a business, think about how many customers you expect on market days, when queues are longest, and choose a mill that can keep up.

## 5. Before starting a milling business

- Choose a place near customers: a market, a shopping centre or a busy village road.
- Get a **single business permit** from your county, and ask about any other permits for food processing.
- Check the power supply, or plan for diesel.
- Keep the grain **dry and clean**: wet maize clogs the screen and can grow mould.

## 6. Care

- Check and turn or replace hammers and screens when they wear.
- Keep belts at the right tension and bearings greased.
- Clean out old flour regularly so it does not spoil.

## Ask us

Tell us what you want to mill and how much per day, and we will suggest a mill and engine. See our [posho mills](/c/posho-mills), on show in Mlolongo, with delivery across Kenya and Lipa Mdogo Mdogo available.`,
  },
];
