// Everything that differs between the trackers and the calendar months. Page ids and habit numbers are saved, so keep them.
const rest = ["What worked", "What didn't"];
const TRACKERS = {
  himym: {
    name: "Legendary", show: "How I Met Your Mother", days: 90, span: 15, head: "'DM Serif Display'", body: "'DM Sans'",
    setup: "The Playbook", why: "Why I'm doing this", chart: "Progress line", note: "Best moment of these 15 days",
    tick: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z", acc: "#1C2B4A", tint: "#E9EDF5", hot: "#F9D71C",
    moods: ["Rough", "Nope", "Meh", "Good", "Legendary"],
    ch: [["Suit up", "#1C2B4A", "#E9EDF5"], ["Challenge accepted", "#8B3A22", "#F9EBE4"], ["Wait for it", "#23384A", "#E6EDF2"],
         ["Bring it in", "#1F5B4A", "#E5F0EC"], ["I do. Every day", "#6B3B4F", "#F4E9ED"], ["Legendary", "#7A5B00", "#FFF6D1"]],
    ck: [[30, "Thirty days in", "#8E2A1E", "#FAEAE6", ["Working", "Not working", "Days 31 to 60, I will"]],
         [60, "Sixty days. Breathe", "#8A4A2C", "#F8ECE4", ["Working", "Not working", "Days 61 to 90, I will"]]],
    fin: ["Day 90. High five!", ["The habit that stuck", "The day I nearly quit, and didn't", "What changed in me", "Next 90 days"]]
  },
  bbt: {
    name: "The habit theory", show: "The Big Bang Theory", days: 90, span: 15, head: "'Bowlby One'", body: "'Space Grotesk'",
    setup: "The self agreement", why: "Why I'm running this experiment", chart: "The curve", note: "Lab notes",
    tick: "M12 1.500 21.500 6.700v10.600L12 22.500 2.500 17.300V6.700Z", acc: "#0E6464", tint: "#E3F1F0", hot: "#F2B418",
    moods: ["Rough", "Grim", "Hmm", "Good", "Bazinga!"],
    ch: [["The fresh start hypothesis", "#0E6464", "#E3F1F0"], ["The flexed muscle experiment", "#B3261E", "#FBE9E7"], ["The bad day paradox", "#1F2F5C", "#E8ECF6"],
         ["The group hug constant", "#5B3480", "#F0E9F6"], ["The stay weird principle", "#2E6B34", "#E7F2E8"], ["The victory theorem", "#8A5A00", "#FFF3D0"]],
    ck: [[30, "Peer review", "#1F2A28", "#E9EEEC", [...rest, "Days 31 to 60, I'll change"]],
         [60, "Intermission", "#7A1518", "#F8E8E8", [...rest, "Days 61 to 90, I'll change"]]],
    fin: ["Q.E.D.", ["The habit that stuck", "The most surprising result", "What changed in me", "Next experiment"]]
  },
  b99: {
    name: "The habit case", show: "Brooklyn Nine-Nine", days: 90, span: 15, head: "'Anton'", body: "'IBM Plex Sans'",
    setup: "Morning briefing", why: "Motive: why I'm doing this", chart: "The evidence", note: "Detective's notes",
    tick: "M12 1.500 15 4l6.500-.500v9.500c0 4.800-4 8-9.500 10-5.500-2-9.500-5.200-9.500-10V3.500L9 4Z", acc: "#16181D", tint: "#F0EFEA", hot: "#FFD400",
    moods: ["Rough", "Hmph", "Fine", "Good", "Nine-Nine!"],
    ch: [["Case opened", "#1D3557", "#E8EDF4"], ["The usual suspects", "#24272E", "#EDEEF0"], ["Rough shift", "#2C5268", "#E5EEF2"],
         ["Backup arrived", "#8A3B1C", "#F8EAE1"], ["Undercover", "#35502B", "#EAF0E5"], ["The final heist", "#5A2A6B", "#F2E9F5"]],
    ck: [[30, "Captain's review", "#1D2B45", "#E9ECF2", [...rest, "Days 31 to 60, I'll change"]],
         [60, "Cake break", "#7A2430", "#F8E9EB", [...rest, "Days 61 to 90, I'll change"]]],
    fin: ["Ninety days. Solved.", ["The habit that stuck", "The day I nearly quit", "What changed in me", "Next case"]], bonus: true
  },
  mf: {
    name: "Modern habits", show: "Modern Family", days: 95, span: 19, head: "'Bodoni Moda'", body: "'Jost'",
    setup: "The house rules", why: "Why I'm doing this", chart: "Ups and downs", note: "To the camera",
    tick: "M12 2 21.500 10.500V22h-19V10.500Z", acc: "#2A2C30", tint: "#EEF0F1", hot: "#FF9468",
    moods: ["Stella!", "Meh", "Fine", "Good", "Great"],
    ch: [["The staircase", "#3F6275", "#E8EFF2"], ["The couch", "#6B3A48", "#F5EAED"], ["The dinner table", "#1F5B57", "#E4F0EE"],
         ["The backyard", "#4F6B2C", "#EDF2E3"], ["The aisle", "#A8476A", "#FAEAF0"]],
    ck: [[38, "The interview", "#33424B", "#EAEEF0", [...rest, "Days 39 to 76, I'll change"]],
         [76, "Who's a good human?", "#9C3512", "#FBEDE6", [...rest, "The last 19 days, I'll change"]]],
    fin: ["Ninety-five days, together", ["The habit that's family now", "The day I nearly quit", "Next season"]]
  }
};
const MONTHS = [
  ["January", "#4B2E6B", "#EFE9F5", "fresh start, same couch", "Welcome to {year}. You're gonna love it."],
  ["February", "#B0405F", "#F8E9EE", "the lobster month", ""],
  ["March", "#2F6B4F", "#E8F1EC", "brew & bloom", ""],
  ["April", "#8F6508", "#FBF3DF", "spring things", "Spring cleaning? Monica approves."],
  ["May", "#B1531F", "#FBEDE3", "pivot, pivot, PIVOT", "PIVOT! PIVOT! PIVOT!"],
  ["June", "#2C69C9", "#E7EFFB", "hello, summer", "Sun's out, friends out."],
  ["July", "#6B4C9A", "#EFEAF6", "the one in july", "Could July BE any warmer?"],
  ["August", "#1E7271", "#E5F2F1", "slow & sunny", ""],
  ["September", "#B5532A", "#FAEBE3", "back to it", "Back to Central Perk."],
  ["October", "#3A2B33", "#F1ECEE", "sweater weather", "Spooky season, Central Perk style."],
  ["November", "#8A4A2C", "#F6ECE5", "thankful, always", ""],
  ["December", "#A8323A", "#F8E8E9", "the one at the end", "Happy Holiday Armadillo season!"]
];
