/**
 * Static content written for Unmetered Focus: category presets and the
 * motivational lines on the blocked page. Nothing here is downloaded.
 */

export interface Preset {
  id: "social" | "video" | "news" | "shopping";
  name: string;
  description: string;
  sites: string[];
}

export const PRESETS: readonly Preset[] = [
  {
    id: "social",
    name: "Social media",
    description: "Feeds and timelines",
    sites: [
      "facebook.com",
      "instagram.com",
      "x.com",
      "twitter.com",
      "tiktok.com",
      "reddit.com",
      "linkedin.com",
      "pinterest.com",
      "snapchat.com",
      "threads.net",
      "bsky.app",
      "tumblr.com",
    ],
  },
  {
    id: "video",
    name: "Video and streaming",
    description: "Video sites and live streams",
    sites: [
      "youtube.com",
      "netflix.com",
      "twitch.tv",
      "primevideo.com",
      "disneyplus.com",
      "hulu.com",
      "max.com",
      "vimeo.com",
      "dailymotion.com",
      "kick.com",
    ],
  },
  {
    id: "news",
    name: "News",
    description: "Headlines and aggregators",
    sites: [
      "news.google.com",
      "cnn.com",
      "bbc.com",
      "bbc.co.uk",
      "nytimes.com",
      "theguardian.com",
      "foxnews.com",
      "washingtonpost.com",
      "reuters.com",
      "apnews.com",
      "news.ycombinator.com",
      "buzzfeed.com",
    ],
  },
  {
    id: "shopping",
    name: "Shopping",
    description: "Online stores and marketplaces",
    sites: [
      "amazon.com",
      "ebay.com",
      "etsy.com",
      "aliexpress.com",
      "temu.com",
      "shein.com",
      "walmart.com",
      "target.com",
      "bestbuy.com",
      "wish.com",
    ],
  },
];

export const QUOTES: readonly string[] = [
  "This will still be here later. Your attention is needed now.",
  "Small, focused stretches add up to big things.",
  "You decided this earlier, with a clear head. Trust that decision.",
  "One task at a time is the fastest way through the list.",
  "Boredom is often the moment right before a good idea.",
  "Take a breath. What were you about to do?",
  "The work in front of you is the most interesting thing you could do right now.",
  "A short walk or a glass of water beats another scroll.",
  "Finishing feels better than refreshing.",
  "Protect the quiet. It is where the deep work happens.",
  "Every time you come back to the task, the habit gets stronger.",
  "Distraction is normal. Returning is the skill.",
];

/** One line per day, so reloading the page doesn't shuffle it. */
export function quoteFor(now: number): string {
  const day = Math.floor(
    (now - new Date(now).getTimezoneOffset() * 60_000) / 86_400_000,
  );
  return QUOTES[((day % QUOTES.length) + QUOTES.length) % QUOTES.length]!;
}
