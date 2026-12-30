/**
 * Delivery areas: the pages at /delivery and /delivery/<slug>.
 * Only a few places have a page of their own, each with advice that is really different there (water, altitude,
 * crops). Do not add near-identical pages for every town: Google treats those as "doorway" pages and may demote
 * the whole site. Every county is covered by /delivery. Nothing here may suggest a branch: the showroom is in
 * Site settings, and prices, stock and contacts always come from the live shop.
 */

export type Place = {
  slug: string;
  name: string;
  county: string;
  /** The showroom's own town (not a delivery destination). */
  showroom?: boolean;
  title: string;
  heading: string;
  intro: string;
  /** Getting the machine there. */
  route: string;
  /** What to think about here, before choosing a machine. */
  advice: { title: string; text: string }[];
  /** Machines that suit the area: category slugs with the reason. */
  needs: { slug: string; why: string }[];
  /** Towns and counties around it. */
  nearby: string[];
};

export const PLACES: Place[] = [
  {
    slug: "mlolongo",
    name: "Mlolongo",
    county: "Machakos",
    showroom: true,
    title: "Farm Machinery Shop in Mlolongo",
    heading: "Farm machinery showroom in Mlolongo",
    intro: "Our showroom is in Mlolongo, on the Mombasa Road side of Nairobi, between the city and Athi River. Come and compare machines, ask questions and collect your order yourself.",
    route: "Mlolongo is in Mavoko, Machakos County, about 20 km from Nairobi city centre along Mombasa Road. Call before you travel so we can confirm that the machine you want is on display or ready to collect.",
    advice: [
      { title: "Before you come", text: "Many machines are brought in to order. Tell us the model you want to see and we will tell you whether it is at the showroom that day." },
      { title: "Collecting a machine", text: "Bring your order number and a vehicle that can carry the weight. Small pumps, sprayers and hand tools fit in a car; engines, posho mills and large chaff cutters need a pickup or a small lorry." },
      { title: "What to bring", text: "For a pump, know the depth of your water and the distance to the tank. For a chaff cutter, know how many animals you feed. For a motor or mill, know whether you have single-phase or three-phase power." },
    ],
    needs: [
      { slug: "chaff-cutters", why: "for zero-grazing dairy farms around Machakos, Kitengela and Ruai" },
      { slug: "water-pumps", why: "for boreholes, tanks and small irrigated plots in the dry Athi plains" },
      { slug: "generators", why: "for workshops, shops and building sites along Mombasa Road" },
      { slug: "tools-and-equipment", why: "for garages, builders and farm repairs" },
    ],
    nearby: ["Syokimau", "Athi River", "Katani", "Kitengela", "Embakasi", "Utawala", "Machakos town"],
  },
  {
    slug: "nairobi",
    name: "Nairobi",
    county: "Nairobi",
    title: "Farm Machinery in Nairobi: Prices and Delivery",
    heading: "Farm machinery and equipment in Nairobi",
    intro: "Buyers in Nairobi can visit the Mlolongo showroom, collect the same machine they saw, or have it delivered to the estate, workshop or farm.",
    route: "The showroom is about 20 km from the city centre along Mombasa Road. Tell us the estate or road and how a vehicle can reach the site, and we confirm the delivery cost before you pay.",
    advice: [
      { title: "Check your power supply first", text: "Most homes and small shops have single-phase power, which limits the size of electric motor you can run. Larger mills and motors usually need three-phase power, or a petrol or diesel engine instead." },
      { title: "Noise and neighbours", text: "In estates and flats a silent (enclosed) generator is the better choice over an open one. Electric chaff cutters and mills are also quieter than engine-driven ones." },
      { title: "Farming on a small plot", text: "For a few zero-grazed cows, goats or a poultry unit, a compact chaff cutter or a small incubator is enough. A bigger machine costs more to run and takes space." },
    ],
    needs: [
      { slug: "generators", why: "for backup power in homes, shops and offices" },
      { slug: "car-care-and-garage", why: "for car washes and garages" },
      { slug: "posho-mills", why: "for milling businesses in busy estates" },
      { slug: "incubators", why: "for urban and peri-urban poultry keepers" },
      { slug: "solar-and-power", why: "for lighting and backup without fuel" },
    ],
    nearby: ["Kiambu", "Ruiru", "Thika", "Kikuyu", "Ongata Rongai", "Ngong", "Kitengela", "Kajiado County"],
  },
  {
    slug: "mombasa",
    name: "Mombasa",
    county: "Mombasa",
    title: "Farm Machinery in Mombasa: Prices and Delivery",
    heading: "Farm machinery and equipment delivered to Mombasa",
    intro: "Order from our Mlolongo showroom and we arrange delivery to Mombasa and the rest of the Coast, for farms, water projects, hotels and workshops.",
    route: "Mombasa is about 480 km from Nairobi by road, and our showroom is already on the Mombasa Road side of the city. We confirm the delivery cost and timing for your machine before you pay.",
    advice: [
      { title: "Salty air and salty water", text: "Sea air rusts bare steel quickly, and some coastal boreholes and wells are salty. Tell us if your water is salty before you choose a pump, rinse equipment with fresh water after use, and store it under cover." },
      { title: "Heat", text: "Engines and generators run hotter at the Coast. Give them shade and open air on all sides, check the oil more often, and choose a generator with some spare capacity." },
      { title: "Full engine power at sea level", text: "Petrol and diesel engines give their full rated power near sea level, so you do not need to go up a size to allow for altitude as farms in the highlands do." },
    ],
    needs: [
      { slug: "water-pumps", why: "for wells, boreholes and irrigation in Kilifi and Kwale" },
      { slug: "generators", why: "for hotels, shops, cold rooms and homes" },
      { slug: "solar-and-power", why: "for water heating, lighting and backup power" },
      { slug: "posho-mills", why: "for maize and cassava flour milling" },
    ],
    nearby: ["Kilifi", "Malindi", "Mtwapa", "Kwale", "Ukunda", "Voi", "Taita-Taveta", "Lamu"],
  },
  {
    slug: "kisumu",
    name: "Kisumu",
    county: "Kisumu",
    title: "Farm Machinery in Kisumu: Prices and Delivery",
    heading: "Farm machinery and equipment delivered to Kisumu",
    intro: "Order from our Mlolongo showroom and we arrange delivery to Kisumu and the Lake Victoria counties, for irrigated plots, rice and maize growers, dairy farms and millers.",
    route: "Kisumu is about 350 km from Nairobi by road. Tell us the nearest town or market and the road to the farm, and we confirm the delivery cost and timing before you pay.",
    advice: [
      { title: "Pumping from the lake or a river", text: "Lake and river water carries sand, weeds and mud. Use a strainer on the suction pipe, keep the pump close to the water, and choose a pump by how high and how far it must push the water, not only by pipe size." },
      { title: "Low, flat and flood-prone land", text: "Around Ahero and Nyando, put engines and motors on a raised base, or use a portable pump you can move when the water rises." },
      { title: "Choosing a posho mill", text: "Decide first whether customers want whole-grain flour or sifted Grade 1 flour, because Grade 1 also needs a huller. Then match the motor or diesel engine to the power available at your market." },
    ],
    needs: [
      { slug: "water-pumps", why: "for irrigating vegetables and rice from the lake, rivers and shallow wells" },
      { slug: "irrigation", why: "for pipes and hoses to carry water across the plot" },
      { slug: "posho-mills", why: "for maize, sorghum and cassava milling at local markets" },
      { slug: "farm-equipment", why: "for spraying, shelling and rice milling" },
    ],
    nearby: ["Ahero", "Siaya", "Homa Bay", "Busia", "Kakamega", "Vihiga", "Kisii", "Migori"],
  },
  {
    slug: "nakuru",
    name: "Nakuru",
    county: "Nakuru",
    title: "Farm Machinery in Nakuru: Prices and Delivery",
    heading: "Farm machinery and equipment delivered to Nakuru",
    intro: "Order from our Mlolongo showroom and we arrange delivery to Nakuru and the central Rift Valley, for dairy, maize, wheat, potato and vegetable farms.",
    route: "Nakuru is about 160 km from Nairobi by road. Farms off the main road should tell us the access road and the nearest centre, so we can confirm the right vehicle and the delivery cost before you pay.",
    advice: [
      { title: "Feeding dairy cows", text: "If you make silage, choose a chaff cutter by how many kilograms it cuts in an hour and how long your harvest takes. For daily feeding of a few cows, a smaller machine is cheaper to buy and run." },
      { title: "Allow for altitude", text: "Nakuru is roughly 1,850 m above sea level. As a rule of thumb a petrol or diesel engine without a turbo loses about 3% of its power for every 300 m, so choose the next size up for heavy work." },
      { title: "Potatoes and vegetables", text: "Around Molo, Njoro and Naivasha, a motorised sprayer and a reliable irrigation pump usually save more labour than any other small machine." },
    ],
    needs: [
      { slug: "chaff-cutters", why: "for napier, maize stalks and silage on dairy farms" },
      { slug: "dairy-equipment", why: "for milking and selling milk" },
      { slug: "tractors", why: "for ploughing and transport on small and medium farms" },
      { slug: "water-pumps", why: "for irrigation around Naivasha, Subukia and Bahati" },
    ],
    nearby: ["Naivasha", "Gilgil", "Njoro", "Molo", "Nyahururu", "Narok", "Kericho", "Baringo"],
  },
  {
    slug: "eldoret",
    name: "Eldoret",
    county: "Uasin Gishu",
    title: "Farm Machinery in Eldoret: Prices and Delivery",
    heading: "Farm machinery and equipment delivered to Eldoret",
    intro: "Order from our Mlolongo showroom and we arrange delivery to Eldoret and the North Rift, for maize, wheat and dairy farms.",
    route: "Eldoret is about 310 km from Nairobi by road. If you need a machine for planting or harvest, order early: we confirm the timing and delivery cost for your machine before you pay.",
    advice: [
      { title: "High altitude takes engine power", text: "Eldoret is about 2,100 m above sea level. An engine without a turbo can lose around a fifth of its rated power there, so go up a size for chaff cutters, mills, pumps and generators that work hard." },
      { title: "Pumps lift less from below", text: "Air pressure is lower at altitude, so a surface pump cannot suck water from as deep as it can at the Coast. Put it as close to the water as you can, or use a submersible pump." },
      { title: "Maize harvest", text: "Match the sheller or mill to the bags you handle in a day, and dry the maize well first: damp grain clogs machines and stores badly." },
    ],
    needs: [
      { slug: "tractors", why: "for land preparation and farm transport" },
      { slug: "farm-equipment", why: "for shelling, spraying and milling" },
      { slug: "chaff-cutters", why: "for dairy feed and silage" },
      { slug: "engines-and-motors", why: "for driving mills, pumps and cutters" },
    ],
    nearby: ["Kitale", "Kapsabet", "Iten", "Burnt Forest", "Turbo", "Trans Nzoia", "Nandi", "Elgeyo-Marakwet"],
  },
];

/** All 47 counties by region, for /delivery. */
export const REGIONS: { name: string; counties: string[] }[] = [
  { name: "Nairobi and Central", counties: ["Nairobi", "Kiambu", "Murang'a", "Nyeri", "Kirinyaga", "Nyandarua"] },
  { name: "Eastern", counties: ["Machakos", "Makueni", "Kitui", "Embu", "Tharaka-Nithi", "Meru", "Isiolo", "Marsabit"] },
  { name: "Coast", counties: ["Mombasa", "Kilifi", "Kwale", "Taita-Taveta", "Tana River", "Lamu"] },
  { name: "Rift Valley", counties: ["Nakuru", "Uasin Gishu", "Trans Nzoia", "Nandi", "Kericho", "Bomet", "Narok", "Kajiado", "Baringo", "Elgeyo-Marakwet", "Laikipia", "Samburu", "West Pokot", "Turkana"] },
  { name: "Western", counties: ["Kakamega", "Bungoma", "Busia", "Vihiga"] },
  { name: "Nyanza", counties: ["Kisumu", "Siaya", "Homa Bay", "Migori", "Kisii", "Nyamira"] },
  { name: "North Eastern", counties: ["Garissa", "Wajir", "Mandera"] },
];
