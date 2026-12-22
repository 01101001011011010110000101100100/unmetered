//! Abbreviations, units and symbols as words.

pub const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

pub struct Money {
    pub sign: char,
    pub one: &'static str,
    pub many: &'static str,
    /// One hundredth. Empty where there is none.
    pub part: &'static str,
    pub parts: &'static str,
}

const fn money(
    sign: char,
    one: &'static str,
    many: &'static str,
    part: &'static str,
    parts: &'static str,
) -> Money {
    Money {
        sign,
        one,
        many,
        part,
        parts,
    }
}

pub const MONEY: [Money; 5] = [
    money('$', "dollar", "dollars", "cent", "cents"),
    money('€', "euro", "euros", "cent", "cents"),
    money('£', "pound", "pounds", "penny", "pence"),
    money('¥', "yen", "yen", "", ""),
    money('₹', "rupee", "rupees", "", ""),
];

/// Read like this only after an amount of money.
pub const SIZES: [(&str, &str); 7] = [
    ("k", "thousand"),
    ("K", "thousand"),
    ("m", "million"),
    ("M", "million"),
    ("bn", "billion"),
    ("B", "billion"),
    ("tn", "trillion"),
];

/// Read like this only after a number: the unit, one of it, several of it.
pub const UNITS: [(&str, &str, &str); 43] = [
    ("%", "percent", "percent"),
    ("°", "degree", "degrees"),
    ("°C", "degree Celsius", "degrees Celsius"),
    ("°F", "degree Fahrenheit", "degrees Fahrenheit"),
    ("km", "kilometer", "kilometers"),
    ("m", "meter", "meters"),
    ("cm", "centimeter", "centimeters"),
    ("mm", "millimeter", "millimeters"),
    ("mi", "mile", "miles"),
    ("ft", "foot", "feet"),
    ("kg", "kilogram", "kilograms"),
    ("g", "gram", "grams"),
    ("mg", "milligram", "milligrams"),
    ("lb", "pound", "pounds"),
    ("lbs", "pound", "pounds"),
    ("oz", "ounce", "ounces"),
    ("l", "liter", "liters"),
    ("L", "liter", "liters"),
    ("ml", "milliliter", "milliliters"),
    ("mL", "milliliter", "milliliters"),
    ("km/h", "kilometer per hour", "kilometers per hour"),
    ("mph", "mile per hour", "miles per hour"),
    ("h", "hour", "hours"),
    ("hr", "hour", "hours"),
    ("hrs", "hour", "hours"),
    ("min", "minute", "minutes"),
    ("s", "second", "seconds"),
    ("sec", "second", "seconds"),
    ("ms", "millisecond", "milliseconds"),
    ("KB", "kilobyte", "kilobytes"),
    ("MB", "megabyte", "megabytes"),
    ("GB", "gigabyte", "gigabytes"),
    ("TB", "terabyte", "terabytes"),
    ("MB/s", "megabyte per second", "megabytes per second"),
    ("GB/s", "gigabyte per second", "gigabytes per second"),
    ("Mbps", "megabit per second", "megabits per second"),
    ("Hz", "hertz", "hertz"),
    ("kHz", "kilohertz", "kilohertz"),
    ("MHz", "megahertz", "megahertz"),
    ("GHz", "gigahertz", "gigahertz"),
    ("W", "watt", "watts"),
    ("kW", "kilowatt", "kilowatts"),
    ("x", "times", "times"),
];

/// The full stop belongs to these and ends no sentence.
pub const SHORT: [(&str, &str); 20] = [
    ("Mr.", "Mr."),
    ("Mrs.", "Mrs."),
    ("Ms.", "Ms."),
    ("Dr.", "Dr."),
    ("Prof.", "Professor"),
    ("Jr.", "Junior"),
    ("Sr.", "Senior"),
    ("Mt.", "Mount"),
    ("e.g.", "for example"),
    ("i.e.", "that is"),
    ("vs.", "versus"),
    ("vs", "versus"),
    ("approx.", "approximately"),
    ("dept.", "department"),
    ("est.", "estimated"),
    ("incl.", "including"),
    ("w/", "with"),
    ("w/o", "without"),
    ("Wi-Fi", "Wi-Fi"),
    ("WiFi", "Wi-Fi"),
];

/// Symbols that stand alone between words.
pub const SYMBOLS: [(&str, &str); 12] = [
    ("&", "and"),
    ("+", "plus"),
    ("=", "equals"),
    ("@", "at"),
    ("%", "percent"),
    ("×", "times"),
    ("÷", "divided by"),
    ("±", "plus or minus"),
    ("≈", "about"),
    ("<", "less than"),
    (">", "greater than"),
    ("°", "degrees"),
];

pub const FRACTIONS: [(&str, &str); 10] = [
    ("½", "a half"),
    ("¼", "a quarter"),
    ("¾", "three quarters"),
    ("⅓", "a third"),
    ("⅔", "two thirds"),
    ("1/2", "a half"),
    ("1/3", "a third"),
    ("2/3", "two thirds"),
    ("1/4", "a quarter"),
    ("3/4", "three quarters"),
];

/// Endings of web addresses that are written without "https://".
pub const SITES: [&str; 13] = [
    "com", "org", "net", "io", "ai", "dev", "app", "co", "uk", "de", "eu", "edu", "gov",
];

/// The plain letters of an accented one.
pub fn unaccented(c: char) -> Option<&'static str> {
    Some(match c {
        'à'..='å' | 'ā' | 'ă' | 'ą' => "a",
        'À'..='Å' | 'Ā' | 'Ă' | 'Ą' => "A",
        'æ' => "ae",
        'Æ' => "Ae",
        'ç' | 'ć' | 'č' => "c",
        'Ç' | 'Ć' | 'Č' => "C",
        'ď' | 'đ' | 'ð' => "d",
        'Ď' | 'Đ' | 'Ð' => "D",
        'è'..='ë' | 'ē' | 'ė' | 'ę' | 'ě' => "e",
        'È'..='Ë' | 'Ē' | 'Ė' | 'Ę' | 'Ě' => "E",
        'ğ' => "g",
        'Ğ' => "G",
        'ì'..='ï' | 'ī' | 'į' | 'ı' => "i",
        'Ì'..='Ï' | 'Ī' | 'Į' | 'İ' => "I",
        'ł' => "l",
        'Ł' => "L",
        'ñ' | 'ń' | 'ň' => "n",
        'Ñ' | 'Ń' | 'Ň' => "N",
        'ò'..='ö' | 'ø' | 'ō' | 'ő' => "o",
        'Ò'..='Ö' | 'Ø' | 'Ō' | 'Ő' => "O",
        'œ' => "oe",
        'Œ' => "Oe",
        'ř' => "r",
        'Ř' => "R",
        'ś' | 'ş' | 'š' | 'ș' => "s",
        'Ś' | 'Ş' | 'Š' | 'Ș' => "S",
        'ß' => "ss",
        'ť' | 'ţ' | 'ț' => "t",
        'Ť' | 'Ţ' | 'Ț' => "T",
        'þ' => "th",
        'Þ' => "Th",
        'ù'..='ü' | 'ū' | 'ů' | 'ű' => "u",
        'Ù'..='Ü' | 'Ū' | 'Ů' | 'Ű' => "U",
        'ý' | 'ÿ' => "y",
        'Ý' => "Y",
        'ź' | 'ż' | 'ž' => "z",
        'Ź' | 'Ż' | 'Ž' => "Z",
        'ﬁ' => "fi",
        'ﬂ' => "fl",
        'ª' | 'º' => "",
        _ => return None,
    })
}
