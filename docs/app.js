const albums = [
  {
    title: "2025 迎新送新论坛",
    date: "2025-08-23",
    photos: [
      ["welcome-group-2025", "新老校友在西安合影"],
      ["welcome-students-2025", "新一届复旦学子登台"],
      ["welcome-6793", "石德忠秘书长在迎新送新论坛现场", "石德忠"],
      ["welcome-6828", "石德忠秘书长与校友交流", "石德忠"],
      ["welcome-forum-2025", "迎新送新论坛现场"],
      ["welcome-6791", "石德忠秘书长在论坛讲台前", "石德忠"],
    ],
  },
  {
    title: "复旦书屋揭牌",
    date: "2025-05-09",
    photos: [
      ["library-opening-2025", "复旦书屋揭牌现场"],
      ["library-group-2025", "校友在复旦书屋合影"],
      ["library-talk-2025", "校友座谈交流"],
    ],
  },
  {
    title: "文化遗产研究院参访",
    date: "2024-05-26",
    photos: [
      ["heritage-talk-2024", "校友参访西北工业大学文化遗产研究院"],
      ["heritage-workshop-2024", "研究院里的现场交流"],
    ],
  },
  {
    title: "2024 新春嘉年华",
    date: "2024-01-20",
    photos: [
      ["stage-2024", "嘉年华舞台上的主持人"],
      ["music-2024", "校友同台演唱"],
      ["hero-2024", "新春嘉年华会场"],
      ["meeting-3584", "蒲小川会长在会员大会上发言", "蒲小川"],
      ["meeting-3576", "石德忠秘书长在会员大会现场", "石德忠"],
      ["meeting-3622", "蒲小川会长在授聘仪式上", "蒲小川"],
      ["meeting-3689", "蒲小川会长与获奖校友合影", "蒲小川"],
      ["carnival-4044", "蒲小川会长与校友同台朗诵", "蒲小川"],
    ],
  },
];

const feature = document.querySelector(".feature");
const viewer = document.querySelector(".viewer");
let featureIndex = 0;
let currentAlbum;
let photoIndex;

function setPhoto(image, [name, description]) {
  image.src = `./assets/${name}.webp`;
  image.alt = description;
}

function setDate(time, date) {
  time.dateTime = date;
  time.textContent = date.replaceAll("-", ".");
}

function setCounter(container, index, length) {
  const total = document.createElement("span");
  total.textContent = ` / ${String(length).padStart(2, "0")}`;
  container.querySelector(".counter").replaceChildren(String(index + 1).padStart(2, "0"), total);
}

function showFeature(step) {
  featureIndex = (featureIndex + step + albums.length) % albums.length;
  const album = albums[featureIndex];
  setPhoto(feature.querySelector(".feature-photo img"), album.photos[0]);
  feature.querySelector("h2").textContent = album.title;
  setDate(feature.querySelector("time"), album.date);
  setCounter(feature, featureIndex, albums.length);
}

function showPhoto(step) {
  const photos = currentAlbum.photos;
  photoIndex = (photoIndex + step + photos.length) % photos.length;
  setPhoto(viewer.querySelector(".full-photo"), photos[photoIndex]);
  viewer.querySelector("p").textContent = photos[photoIndex][1];
  setCounter(viewer, photoIndex, photos.length);
}

function openAlbum(album, start = 0) {
  currentAlbum = album;
  photoIndex = start;
  viewer.querySelector("h2").textContent = album.title;
  showPhoto(0);
  viewer.showModal();
}

function connectArrows(container, move) {
  container.querySelector(".prev").addEventListener("click", () => move(-1));
  container.querySelector(".next").addEventListener("click", () => move(1));
  container.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  });
}

connectArrows(feature, showFeature);
connectArrows(viewer, showPhoto);
showFeature(0);
feature.querySelector(".feature-photo").addEventListener("click", () => openAlbum(albums[featureIndex]));
for (const button of document.querySelectorAll('[aria-controls="forum-2026"]')) {
  button.addEventListener("click", () => document.querySelector("#forum-2026").showModal());
}
viewer.querySelector(".close").addEventListener("click", () => viewer.close());
viewer.addEventListener("click", (event) => {
  if (event.target === viewer) viewer.close();
});

const albumTemplate = document.querySelector("#album-template");
for (const album of albums) {
  const button = albumTemplate.content.firstElementChild.cloneNode(true);
  setPhoto(button.querySelector(".cover"), album.photos[1]);
  button.querySelector("strong").textContent = album.title;
  button.querySelector(".size").textContent = `${album.photos.length} 张`;
  setDate(button.querySelector("time"), album.date);
  button.addEventListener("click", () => openAlbum(album, 1));
  document.querySelector(".albums").append(button);
}

// Keep each portrait tied to the date of its original event.
for (const button of document.querySelectorAll("[data-person]")) {
  const title = button.dataset.person;
  const photos = albums.flatMap(({ date, photos }) =>
    photos.filter(([, , person]) => person === title)
      .map(([name, caption]) => [name, `${date.replaceAll("-", ".")}  ${caption}`])
  );
  setPhoto(button.querySelector(".cover"), photos[0]);
  const count = document.createElement("span");
  count.textContent = `${photos.length} 张`;
  button.querySelector(".person-label").append(count);
  button.addEventListener("click", () => openAlbum({ title, photos }));
}

const filterButtons = [...document.querySelectorAll("[data-filter]")];
const newsItems = [...document.querySelectorAll(".news-item")];
const visibleCount = document.querySelector("#visible-count");
const newsList = document.querySelector("#news-list");
const moreNews = document.querySelector(".more-news");

function expandNews(expanded) {
  newsList.classList.toggle("expanded", expanded);
  moreNews.setAttribute("aria-expanded", String(expanded));
  moreNews.querySelector("span").textContent = expanded ? "收起动态" : "展开全部动态";
}

moreNews.addEventListener("click", () => {
  const expanded = newsList.classList.contains("expanded");
  expandNews(!expanded);
  if (expanded) document.querySelector("#news").scrollIntoView();
});

function filterNews(filter) {
  for (const button of filterButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
  }
  let visible = 0;
  for (const item of newsItems) {
    const matches = filter === "all" || item.dataset.category.split(" ").includes(filter);
    item.hidden = !matches;
    if (matches) visible += 1;
  }
  visibleCount.textContent = String(visible);
  moreNews.hidden = visible <= 3;
  expandNews(false);
  newsList.scrollTop = 0;
}
filterNews("all");

for (const button of filterButtons) {
  button.addEventListener("click", () => filterNews(button.dataset.filter));
}

for (const link of document.querySelectorAll("[data-program-filter]")) {
  link.addEventListener("click", () => filterNews(link.dataset.programFilter));
}

const menuToggle = document.querySelector(".menu-toggle");
const navigation = document.querySelector("#site-navigation");

function setMenu(open) {
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.title = open ? "关闭导航" : "打开导航";
  menuToggle.setAttribute("aria-label", menuToggle.title);
  menuToggle.firstElementChild.src = `./assets/icons/${open ? "X" : "Menu"}-white.svg`;
  navigation.classList.toggle("is-open", open);
}

menuToggle.addEventListener("click", () => setMenu(!navigation.classList.contains("is-open")));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && navigation.classList.contains("is-open")) {
    setMenu(false);
    menuToggle.focus();
  }
});
document.addEventListener("click", (event) => {
  if (!menuToggle.contains(event.target) && navigation.classList.contains("is-open")) setMenu(false);
});
navigation.querySelector('[href="#news"]').addEventListener("click", () => filterNews("all"));

function markLocation() {
  for (const link of navigation.querySelectorAll("a")) {
    if (link.hash === (location.hash || "#top")) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange", markLocation);
markLocation();

const copyButton = document.querySelector("[data-copy]");
const copyStatus = document.querySelector(".copy-status");
let copyTimer;

async function copyAccount() {
  const value = copyButton.dataset.copy;
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      copied = true;
    }
  } catch {}

  if (!copied) {
    const temporary = document.createElement("textarea");
    temporary.value = value;
    temporary.setAttribute("readonly", "");
    temporary.style.position = "fixed";
    temporary.style.opacity = "0";
    document.body.append(temporary);
    temporary.select();
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    } finally {
      temporary.remove();
    }
  }
  copyStatus.textContent = copied ? "已复制账号" : "请手动选择账号文字进行复制";
  if (!copied) return;

  copyButton.setAttribute("aria-label", "已复制微信公众号账号");
  copyButton.firstElementChild.src = "./assets/icons/Check-white.svg";
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copyStatus.textContent = "";
    copyButton.setAttribute("aria-label", "复制微信公众号账号");
    copyButton.firstElementChild.src = "./assets/icons/Copy-white.svg";
  }, 2200);
}

copyButton.addEventListener("click", copyAccount);
