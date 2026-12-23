/** Full ISO 4217 active-currency list — 131 entries.
 *
 *  Decimal precision follows the official ISO minor-unit exponent: 0 for
 *  currencies with no subdivision in practice, 3 for the Gulf dinar/rial
 *  currencies, 2 otherwise. Copied verbatim from the v1 implementation;
 *  the tuple shape is [code, symbol, name, decimals?].
 */
type CurrencyRow = readonly [code: string, symbol: string, name: string, decimals?: number];

export const CURRENCIES: readonly CurrencyRow[] = [
  ["INR", "\u20B9", "Indian Rupee"],
  ["USD", "$", "US Dollar"],
  ["EUR", "\u20AC", "Euro"],
  ["GBP", "\u00A3", "British Pound"],
  ["AED", "AED ", "UAE Dirham"],
  ["SAR", "SAR ", "Saudi Riyal"],
  ["QAR", "QAR ", "Qatari Riyal"],
  ["KWD", "KWD ", "Kuwaiti Dinar", 3],
  ["BHD", "BHD ", "Bahraini Dinar", 3],
  ["OMR", "OMR ", "Omani Rial", 3],
  ["JOD", "JOD ", "Jordanian Dinar", 3],
  ["IQD", "IQD ", "Iraqi Dinar", 3],
  ["LYD", "LYD ", "Libyan Dinar", 3],
  ["TND", "TND ", "Tunisian Dinar", 3],
  ["NOK", "kr ", "Norwegian Krone"],
  ["SEK", "kr ", "Swedish Krona"],
  ["DKK", "kr ", "Danish Krone"],
  ["ISK", "kr ", "Icelandic Krona", 0],
  ["CHF", "CHF ", "Swiss Franc"],
  ["SGD", "S$", "Singapore Dollar"],
  ["AUD", "A$", "Australian Dollar"],
  ["NZD", "NZ$", "New Zealand Dollar"],
  ["CAD", "C$", "Canadian Dollar"],
  ["HKD", "HK$", "Hong Kong Dollar"],
  ["JPY", "\u00A5", "Japanese Yen", 0],
  ["CNY", "\u00A5", "Chinese Yuan"],
  ["MYR", "RM", "Malaysian Ringgit"],
  ["THB", "\u0E3F", "Thai Baht"],
  ["IDR", "Rp", "Indonesian Rupiah", 0],
  ["PHP", "\u20B1", "Philippine Peso"],
  ["VND", "\u20AB", "Vietnamese Dong", 0],
  ["ZAR", "R", "South African Rand"],
  ["EGP", "E\u00A3", "Egyptian Pound"],
  ["NGN", "\u20A6", "Nigerian Naira"],
  ["KES", "KSh", "Kenyan Shilling"],
  ["GHS", "GH\u20B5", "Ghanaian Cedi"],
  ["TZS", "TSh", "Tanzanian Shilling"],
  ["UGX", "USh", "Ugandan Shilling", 0],
  ["RWF", "RF", "Rwandan Franc", 0],
  ["ZMW", "ZK", "Zambian Kwacha"],
  ["MAD", "MAD ", "Moroccan Dirham"],
  ["DZD", "DZD ", "Algerian Dinar"],
  ["ETB", "Br", "Ethiopian Birr"],
  ["XOF", "CFA", "West African CFA Franc", 0],
  ["XAF", "FCFA", "Central African CFA Franc", 0],
  ["XPF", "CFP", "CFP Franc", 0],
  ["MUR", "\u20A8", "Mauritian Rupee"],
  ["BWP", "P", "Botswana Pula"],
  ["NAD", "N$", "Namibian Dollar"],
  ["PKR", "\u20A8", "Pakistani Rupee"],
  ["BDT", "\u09F3", "Bangladeshi Taka"],
  ["LKR", "Rs", "Sri Lankan Rupee"],
  ["NPR", "Rs", "Nepalese Rupee"],
  ["AFN", "\u060B", "Afghan Afghani"],
  ["MMK", "K", "Myanmar Kyat"],
  ["KHR", "\u17DB", "Cambodian Riel"],
  ["LAK", "\u20AD", "Lao Kip"],
  ["MNT", "\u20AE", "Mongolian Tugrik"],
  ["KZT", "\u20B8", "Kazakhstani Tenge"],
  ["UZS", "so'm", "Uzbekistani Som"],
  ["AZN", "\u20BC", "Azerbaijani Manat"],
  ["GEL", "\u20BE", "Georgian Lari"],
  ["AMD", "\u058F", "Armenian Dram"],
  ["RUB", "\u20BD", "Russian Ruble"],
  ["UAH", "\u20B4", "Ukrainian Hryvnia"],
  ["BYN", "Br", "Belarusian Ruble"],
  ["TRY", "\u20BA", "Turkish Lira"],
  ["ILS", "\u20AA", "Israeli Shekel"],
  ["LBP", "LBP ", "Lebanese Pound"],
  ["JMD", "J$", "Jamaican Dollar"],
  ["TTD", "TT$", "Trinidad and Tobago Dollar"],
  ["BSD", "B$", "Bahamian Dollar"],
  ["BBD", "Bds$", "Barbadian Dollar"],
  ["BZD", "BZ$", "Belize Dollar"],
  ["XCD", "EC$", "East Caribbean Dollar"],
  ["GYD", "G$", "Guyanese Dollar"],
  ["SRD", "SRD ", "Surinamese Dollar"],
  ["CUP", "CUP ", "Cuban Peso"],
  ["DOP", "RD$", "Dominican Peso"],
  ["HTG", "G", "Haitian Gourde"],
  ["GTQ", "Q", "Guatemalan Quetzal"],
  ["HNL", "L", "Honduran Lempira"],
  ["NIO", "C$", "Nicaraguan Cordoba"],
  ["CRC", "\u20A1", "Costa Rican Colon"],
  ["PAB", "B/.", "Panamanian Balboa"],
  ["MXN", "MX$", "Mexican Peso"],
  ["BRL", "R$", "Brazilian Real"],
  ["ARS", "AR$", "Argentine Peso"],
  ["CLP", "CL$", "Chilean Peso", 0],
  ["COP", "COL$", "Colombian Peso"],
  ["PEN", "S/", "Peruvian Sol"],
  ["BOB", "Bs.", "Bolivian Boliviano"],
  ["PYG", "\u20B2", "Paraguayan Guarani", 0],
  ["UYU", "$U", "Uruguayan Peso"],
  ["VES", "Bs.S", "Venezuelan Bolivar"],
  ["PLN", "z\u0142", "Polish Zloty"],
  ["CZK", "K\u010D", "Czech Koruna"],
  ["HUF", "Ft", "Hungarian Forint"],
  ["RON", "lei", "Romanian Leu"],
  ["BGN", "\u043B\u0432", "Bulgarian Lev"],
  ["RSD", "din.", "Serbian Dinar"],
  ["ALL", "L", "Albanian Lek"],
  ["MKD", "\u0434\u0435\u043D", "Macedonian Denar"],
  ["BAM", "KM", "Bosnia-Herzegovina Mark"],
  ["MDL", "L", "Moldovan Leu"],
  ["KRW", "\u20A9", "South Korean Won", 0],
  ["KPW", "\u20A9", "North Korean Won"],
  ["TWD", "NT$", "Taiwan Dollar"],
  ["MOP", "MOP$", "Macanese Pataca"],
  ["FJD", "FJ$", "Fijian Dollar"],
  ["PGK", "K", "Papua New Guinean Kina"],
  ["WST", "WS$", "Samoan Tala"],
  ["TOP", "T$", "Tongan Pa'anga"],
  ["SBD", "SI$", "Solomon Islands Dollar"],
  ["VUV", "VT", "Vanuatu Vatu", 0],
  ["YER", "YER ", "Yemeni Rial"],
  ["SYP", "SYP ", "Syrian Pound"],
  ["IRR", "IRR ", "Iranian Rial"],
  ["SDG", "SDG ", "Sudanese Pound"],
  ["SSP", "SSP ", "South Sudanese Pound"],
  ["SOS", "S", "Somali Shilling"],
  ["DJF", "Fdj", "Djiboutian Franc", 0],
  ["ERN", "Nfk", "Eritrean Nakfa"],
  ["KMF", "CF", "Comorian Franc", 0],
  ["MGA", "Ar", "Malagasy Ariary", 0],
  ["MWK", "MK", "Malawian Kwacha"],
  ["MZN", "MT", "Mozambican Metical"],
  ["ZWL", "Z$", "Zimbabwean Dollar"],
  ["AOA", "Kz", "Angolan Kwanza"],
  ["CDF", "FC", "Congolese Franc"],
  ["XDR", "SDR", "IMF Special Drawing Rights"],
];

export interface Currency {
  code: string;
  symbol: string;
  name: string;
  decimals: number;
}

/**
 * THE THREE CURRENCIES THIS BUSINESS TRADES IN. India bills in rupees, the
 * UAE arm in dirhams, and exports are quoted in dollars. Nothing else is
 * offered anywhere.
 *
 * This is NOT the same list as `CURRENCIES` above and must not replace it.
 * That one is the full ISO table and stays, because it is what FORMATS a
 * figure: a document saved in euros before this rule existed still has to
 * print "€" and two decimals rather than fall back to a rupee sign. What
 * narrows is the CHOICE, not the ability to render what was already
 * chosen.
 */
export const TRADING_CURRENCIES: readonly string[] = ["INR", "USD", "AED"];

/**
 * The codes a picker should offer, given what the record already holds.
 *
 * NEVER DROP THE CURRENT VALUE. A <select> whose list omits its own value
 * renders with nothing selected, and the first save writes whatever the
 * person is then showing — so opening an old euro bill and pressing Save,
 * changing nothing, would silently redenominate it to rupees and leave
 * every figure on it untouched. Offering the stray code back keeps that
 * record editable and lets someone move it onto one of the three
 * deliberately, which is the only way it should ever move.
 */
export function currencyOptions(current?: string | null): string[] {
  const now = String(current ?? "").trim().toUpperCase();
  return now && !TRADING_CURRENCIES.includes(now)
    ? [...TRADING_CURRENCIES, now]
    : [...TRADING_CURRENCIES];
}

const FALLBACK: Currency = { code: "INR", symbol: "₹", name: "Indian Rupee", decimals: 2 };

/** Unknown codes fall back to INR — v1 behaviour, and the safe default for
 *  legacy records written before the currency field existed. */
export function getCurrency(code: string | null | undefined): Currency {
  const found = CURRENCIES.find((c) => c[0] === code);
  if (!found) return FALLBACK;
  return { code: found[0], symbol: found[1], name: found[2], decimals: found[3] ?? 2 };
}

/**
 * What a currency's small change is called, for the amount-in-words line.
 *
 * "Three Thousand Six Hundred Thirty Seven UAE Dirham and Fifty Cents Only"
 * on an invoice to Dubai is wrong in a way a Gulf customer notices
 * immediately: a dirham has fils. Every currency here was falling back to
 * "Cents" because the rupee was the only one that had ever been thought
 * about.
 *
 * Only the ones this business is likely to invoice in are named. Anything
 * else still says Cents, which is at least the common word for a hundredth
 * and is what the fallback has always produced.
 */
export const MINOR_UNIT: Readonly<Record<string, string>> = {
  AED: "Fils", SAR: "Halalas", QAR: "Dirhams", KWD: "Fils", BHD: "Fils",
  OMR: "Baisa", JOD: "Piastres", IQD: "Fils", LYD: "Dirhams", TND: "Millimes",
  YER: "Fils", EGP: "Piastres", LBP: "Piastres", SYP: "Piastres", MAD: "Centimes",
  DZD: "Centimes", GBP: "Pence", EUR: "Cents", CHF: "Rappen",
  NOK: "Ore", SEK: "Ore", DKK: "Ore", ISK: "Aurar",
  PKR: "Paisa", BDT: "Poisha", LKR: "Cents", NPR: "Paisa", AFN: "Pul",
  RUB: "Kopeks", UAH: "Kopiyky", PLN: "Grosz", CZK: "Haleru", HUF: "Filler",
  TRY: "Kurus", ILS: "Agorot", ZAR: "Cents", KES: "Cents", NGN: "Kobo",
  GHS: "Pesewas", TZS: "Cents", UGX: "Cents", MUR: "Cents", BWP: "Thebe",
  THB: "Satang", MYR: "Sen", IDR: "Sen", PHP: "Centavos", VND: "Hao",
  CNY: "Fen", MNT: "Mongo", KZT: "Tiyn", UZS: "Tiyin", AZN: "Qapik",
  GEL: "Tetri", AMD: "Luma", MXN: "Centavos", BRL: "Centavos", ARS: "Centavos",
};

/** The word for a hundredth of this currency. Falls back to "Cents", which
 *  is what every currency used to get. */
export const minorUnitName = (code: string): string =>
  MINOR_UNIT[String(code ?? "").toUpperCase()] ?? "Cents";
