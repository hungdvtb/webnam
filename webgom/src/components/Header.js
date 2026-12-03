"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  branchContainsSlug,
  buildCategoryTree,
  flattenCategoryBranch,
  getSelectedParentIdForSlug,
  orderRootCategories,
} from "@/lib/categoryNavigation";
import { useCart } from "@/context/CartContext";
import { resolveImageObjectUrl, resolveMediaUrl } from "@/lib/media";
import { COMMERCE_ENABLED } from "@/lib/commerceVisibility";

const DEFAULT_BRAND_TITLE = "G\u1ed1m \u0110\u1ea1i Th\u00e0nh";
const DEFAULT_SEARCH_PLACEHOLDER = "B\u1ea1n c\u1ea7n t\u00ecm s\u1ea3n ph\u1ea9m g\u00ec";
const HOME_PATH = "/";
const LEGACY_SEARCH_PLACEHOLDER_KEYS = new Set([
  "ban can tim san pham gi?",
  "ban can tim san pham gi",
  "ban can tim kiem san pham gi?",
  "ban can tim kiem san pham gi",
]);
const DEFAULT_NAV_ITEMS = [
  { id: "header-default-products", title: "S\u1ea3n ph\u1ea9m", url: "/products" },
  { id: "header-default-about", title: "V\u1ec1 ch\u00fang t\u00f4i", url: "/about" },
  { id: "header-default-blog", title: "Ki\u1ebfn th\u1ee9c g\u1ed1m", url: "/blog" },
  { id: "header-default-stores", title: "H\u1ec7 th\u1ed1ng c\u1eeda h\u00e0ng", url: "/stores" },
];
const MOBILE_NAV_META = [
  {
    role: "products",
    labelKeys: ["san pham"],
    hrefKeys: ["/products", "/san-pham"],
    icon: "inventory_2",
    shortLabel: "S\u1ea3n ph\u1ea9m",
    activePrefixes: ["/products", "/product", "/san-pham"],
  },
  {
    role: "about",
    labelKeys: ["ve chung toi"],
    hrefKeys: ["/about"],
    icon: "groups_2",
    shortLabel: "Gi\u1edbi thi\u1ec7u",
    activePrefixes: ["/about"],
  },
  {
    role: "blog",
    labelKeys: ["kien thuc gom"],
    hrefKeys: ["/blog"],
    icon: "menu_book",
    shortLabel: "Ki\u1ebfn th\u1ee9c",
    activePrefixes: ["/blog"],
  },
  {
    role: "stores",
    labelKeys: ["he thong cua hang"],
    hrefKeys: ["/stores", "/he-thong-cua-hang"],
    icon: "location_on",
    shortLabel: "C\u1eeda h\u00e0ng",
    activePrefixes: ["/stores", "/he-thong-cua-hang"],
  },
  {
    role: "cart",
    labelKeys: ["gio hang"],
    hrefKeys: ["/cart"],
    icon: "shopping_cart",
    shortLabel: "Gi\u1ecf h\u00e0ng",
    activePrefixes: ["/cart"],
  },
];
const MOBILE_FALLBACK_NAV_ITEMS = {
  products: { id: "mobile-nav-products-fallback", title: "S\u1ea3n ph\u1ea9m", url: "/products" },
  about: { id: "mobile-nav-about-fallback", title: "Gi\u1edbi thi\u1ec7u", url: "/about" },
  stores: { id: "mobile-nav-stores-fallback", title: "C\u1eeda h\u00e0ng", url: "/stores" },
};
const MOBILE_CART_ITEM = {
  id: "mobile-nav-cart",
  href: "/cart",
  title: "Gi\u1ecf h\u00e0ng",
  shortLabel: "Gi\u1ecf h\u00e0ng",
  icon: "shopping_cart",
  activePrefixes: ["/cart"],
};
const MOBILE_ORDER_ITEM = {
  id: "mobile-nav-order",
  href: "/cart",
  title: "\u0110\u1eb7t h\u00e0ng",
  shortLabel: "\u0110\u1eb7t h\u00e0ng",
  icon: "shopping_bag",
  activePrefixes: ["/cart", "/dat-hang", "/checkout", "/cam-on", "/order-success", "/order-history"],
};
const MOBILE_BOTTOM_LABEL_LINE_MAP = {
  "san pham": ["S\u1ea3n", "ph\u1ea9m"],
  "gioi thieu": ["Gi\u1edbi", "thi\u1ec7u"],
  "thong tin": ["Th\u00f4ng", "tin"],
  "kien thuc": ["Ki\u1ebfn", "th\u1ee9c"],
  "cua hang": ["C\u1eeda", "h\u00e0ng"],
  "gio hang": ["Gi\u1ecf", "h\u00e0ng"],
  "dat hang": ["\u0110\u1eb7t", "h\u00e0ng"],
};
const PRODUCT_INFO_SCROLL_EVENT = "webgom:product-info-section-request";
const PRODUCT_INFO_SHEET_CLOSE_DELAY_MS = 180;
const PRODUCT_INFO_INTRO_HREF = "https://gomdaithanh.com/blog/gioi-thieu-gom-dai-thanh";
const PRODUCT_INFO_MENU_ITEMS = [
  {
    id: "about",
    icon: "groups_2",
    label: "Gi\u1edbi thi\u1ec7u v\u1ec1 ch\u00fang t\u00f4i",
    href: PRODUCT_INFO_INTRO_HREF,
  },
  {
    id: "media",
    icon: "perm_media",
    label: "H\u00ecnh \u1ea3nh & video s\u1ea3n ph\u1ea9m",
    sectionId: "image-video-section",
  },
  {
    id: "reviews",
    icon: "rate_review",
    label: "\u0110\u00e1nh gi\u00e1 v\u00e0 b\u00ecnh lu\u1eadn",
    sectionId: "product-review-section",
  },
  {
    id: "specs",
    icon: "info",
    label: "Th\u00f4ng s\u1ed1 chi ti\u1ebft",
    sectionId: "specs-section",
  },
  {
    id: "description",
    icon: "article",
    label: "M\u00f4 t\u1ea3 s\u1ea3n ph\u1ea9m",
    sectionId: "description-section",
  },
  {
    id: "refund",
    icon: "assignment_return",
    label: "Ch\u00ednh s\u00e1ch \u0111\u1ed5i tr\u1ea3 & ho\u00e0n ti\u1ec1n",
    sectionId: "refund-policy-section",
  },
  {
    id: "inspection",
    icon: "rule",
    label: "Ch\u00ednh s\u00e1ch ki\u1ec3m h\u00e0ng",
    sectionId: "inspection-policy-section",
  },
  {
    id: "shipping",
    icon: "local_shipping",
    label: "Ch\u00ednh s\u00e1ch giao h\u00e0ng",
    sectionId: "shipping-policy-section",
  },
  {
    id: "warranty",
    icon: "workspace_premium",
    label: "Ch\u00ednh s\u00e1ch b\u1ea3o h\u00e0nh",
    sectionId: "warranty-policy-section",
  },
];
const SEARCH_HISTORY_STORAGE_KEY = "webgom_mobile_search_history";
const MAX_SEARCH_HISTORY_ITEMS = 6;
const MOBILE_SEARCH_DEBOUNCE_MS = 320;

const isExternalUrl = (value = "") => /^https?:\/\//i.test(String(value).trim());

const toComparableText = (value = "") =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u0111/g, "d")
    .replace(/\u0110/g, "D")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const normalizeBrandTitle = (value = "") => {
  const trimmed = String(value || "").trim();

  if (!trimmed) return DEFAULT_BRAND_TITLE;

  return toComparableText(trimmed) === "gom dai thanh" ? DEFAULT_BRAND_TITLE : trimmed;
};

const normalizeSearchPlaceholder = (value = "") => {
  const trimmed = String(value || "").trim();

  if (!trimmed) return DEFAULT_SEARCH_PLACEHOLDER;

  return LEGACY_SEARCH_PLACEHOLDER_KEYS.has(toComparableText(trimmed)) ? DEFAULT_SEARCH_PLACEHOLDER : trimmed;
};

const toUpperNavLabel = (value = "") => String(value || "").toLocaleUpperCase("vi-VN");
const normalizePath = (value = "") => {
  const trimmed = String(value || "").trim();

  if (!trimmed) return "/";
  if (isExternalUrl(trimmed) || /^(mailto:|tel:|zalo:)/i.test(trimmed)) return trimmed;

  const [pathOnly] = trimmed.split(/[?#]/);
  const normalized = pathOnly.startsWith("/") ? pathOnly : `/${pathOnly.replace(/^\/+/, "")}`;

  return normalized || "/";
};
const getMobileBottomLabelLines = (value = "") => {
  const label = String(value || "").trim();

  if (!label) return [""];

  const normalized = toComparableText(label);
  const mappedLines = MOBILE_BOTTOM_LABEL_LINE_MAP[normalized];

  return Array.isArray(mappedLines) && mappedLines.length > 0 ? mappedLines : [label];
};
const getProductInfoScrollOffset = () => {
  if (typeof document === "undefined") {
    return 88;
  }

  const stickyHeader = document.querySelector(".mobile-sticky-header-shell");
  const stickyHeaderHeight = Math.round(
    stickyHeader?.getBoundingClientRect?.().height || stickyHeader?.offsetHeight || 0
  );

  return stickyHeaderHeight > 0 ? stickyHeaderHeight + 10 : 88;
};
const scrollToProductInfoSectionId = (sectionId = "", attempt = 0) => {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  const normalizedSectionId = String(sectionId || "").trim();

  if (!normalizedSectionId) {
    return false;
  }

  const targetNode = document.getElementById(normalizedSectionId);

  if (!targetNode) {
    if (attempt < 6) {
      window.setTimeout(() => scrollToProductInfoSectionId(normalizedSectionId, attempt + 1), 180);
    }

    return false;
  }

  const targetTop = Math.max(
    0,
    Math.round(window.scrollY + targetNode.getBoundingClientRect().top - getProductInfoScrollOffset())
  );

  window.scrollTo({ top: targetTop, behavior: "smooth" });
  return true;
};
const getMobileMenuMeta = (item = {}) => {
  const label = toComparableText(item?.title || item?.label || "");
  const href = normalizePath(item?.url || item?.link || "#");

  return (
    MOBILE_NAV_META.find(
      (entry) =>
        entry.labelKeys.some((key) => label.includes(key)) ||
        entry.hrefKeys.includes(href)
    ) || {
      role: null,
      icon: "apps",
      shortLabel: String(item?.title || item?.label || "Menu").trim() || "Menu",
      activePrefixes: [href],
    }
  );
};
const createMobileMenuItem = (item = {}, index = 0) => {
  const meta = getMobileMenuMeta(item);

  return {
    id: String(item?.id ?? `mobile-nav-${index + 1}`),
    href: String(item?.url || item?.link || "#").trim() || "#",
    title: String(item?.title || item?.label || meta.shortLabel).trim() || meta.shortLabel,
    shortLabel: meta.shortLabel,
    icon: meta.icon,
    activePrefixes: meta.activePrefixes,
    role: meta.role,
  };
};
const buildMobileMenuItems = (items = []) => {
  const mappedItems = items.map((item, index) => createMobileMenuItem(item, index));
  const findByRole = (role) => mappedItems.find((item) => item.role === role);

  return [
    findByRole("products") || createMobileMenuItem(MOBILE_FALLBACK_NAV_ITEMS.products),
    findByRole("about") || createMobileMenuItem(MOBILE_FALLBACK_NAV_ITEMS.about),
    findByRole("stores") || createMobileMenuItem(MOBILE_FALLBACK_NAV_ITEMS.stores),
    ...(COMMERCE_ENABLED ? [MOBILE_CART_ITEM, MOBILE_ORDER_ITEM] : []),
  ];
};
const isMobileMenuItemActive = (pathname, item) => {
  const currentPath = normalizePath(pathname);

  return item.activePrefixes.some((prefix) => {
    const normalizedPrefix = normalizePath(prefix);

    if (!normalizedPrefix || normalizedPrefix === "#") {
      return false;
    }

    if (normalizedPrefix === "/") {
      return currentPath === "/";
    }

    return currentPath === normalizedPrefix || currentPath.startsWith(`${normalizedPrefix}/`);
  });
};

const resolveCategoryLogoUrl = (category = {}) => {
  const candidates = [
    resolveImageObjectUrl(category?.logo_image, "thumbnail", ""),
    resolveImageObjectUrl(category?.logoImage, "thumbnail", ""),
    category?.logo_path,
    category?.logoPath,
    category?.logo_url,
    category?.logoUrl,
    category?.logo_image?.thumbnail_url,
    category?.logo_image?.medium_url,
    category?.logo_image?.url,
    category?.logoImage?.thumbnail_url,
    category?.logoImage?.medium_url,
    category?.logoImage?.url,
    category?.logo?.path,
    category?.logo?.url,
    category?.logo?.src,
  ];

  for (const candidate of candidates) {
    const resolved = resolveMediaUrl(candidate);

    if (resolved) {
      return resolved;
    }
  }

  return "";
};

const buildMobileProductCategoryTree = (categories = []) =>
  buildCategoryTree(
    categories.map((category) => ({
      ...category,
      count: Number(category?.products_count || 0),
      logoUrl: resolveCategoryLogoUrl(category),
    }))
  );

const renderNavLink = (item) => {
  const href = String(item?.url || item?.link || "#").trim() || "#";
  const label = String(item?.title || item?.label || "").trim();
  const displayLabel = toUpperNavLabel(label);

  if (!displayLabel) return null;

  if (isExternalUrl(href)) {
    return (
      <a href={href} className="nav-link" target="_blank" rel="noopener noreferrer">
        {displayLabel}
      </a>
    );
  }

  return (
    <Link href={href} className="nav-link">
      {displayLabel}
    </Link>
  );
};

export default function Header({
  menuItems = [],
  brandText = DEFAULT_BRAND_TITLE,
  logoUrl = "",
  searchPlaceholder = DEFAULT_SEARCH_PLACEHOLDER,
  productCategories = [],
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHistory, setSearchHistory] = useState([]);
  const [isSearchHistoryOpen, setIsSearchHistoryOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [isMobileProductsMenuOpen, setIsMobileProductsMenuOpen] = useState(false);
  const [isProductInfoSheetOpen, setIsProductInfoSheetOpen] = useState(false);
  const [productInfoSheetDragY, setProductInfoSheetDragY] = useState(0);
  const [currentMobileCategorySlug, setCurrentMobileCategorySlug] = useState("");
  const [currentMobileSearchParamsString, setCurrentMobileSearchParamsString] = useState("");
  const [selectedMobileParentId, setSelectedMobileParentId] = useState(null);
  const [mobileOrderNotice, setMobileOrderNotice] = useState("");
  const [mobileCartFormReady, setMobileCartFormReady] = useState(false);
  const [mobileThankYouActive, setMobileThankYouActive] = useState(false);
  const { cartCount } = useCart();
  const router = useRouter();
  const pathname = usePathname();
  const searchInputRef = useRef(null);
  const searchHistoryRef = useRef(null);
  const mobileProductsMenuRef = useRef(null);
  const mobileProductsToggleRef = useRef(null);
  const mobileProductsListRef = useRef(null);
  const productInfoSheetRef = useRef(null);
  const productInfoSheetDragRef = useRef({
    pointerId: null,
    startY: 0,
    currentY: 0,
  });
  const mobileOrderNoticeTimerRef = useRef(null);
  const lastSearchTouchTimestampRef = useRef(0);
  const cartBadgeLabel = cartCount > 99 ? "99+" : cartCount;
  const navigationItems = (menuItems.length > 0 ? menuItems : DEFAULT_NAV_ITEMS).filter((item) =>
    COMMERCE_ENABLED || !["/cart", "/checkout", "/dat-hang"].some((route) => {
      const href = String(item.url || item.link || "").split("?")[0];
      return href === route || href.startsWith(route + "/");
    })
  );
  const mobileMenuItems = buildMobileMenuItems(navigationItems);
  const mobileProductCategoryTree = buildMobileProductCategoryTree(productCategories);
  const orderedMobileProductCategories = orderRootCategories(
    mobileProductCategoryTree,
    selectedMobileParentId
  );
  const currentNormalizedPath = normalizePath(pathname);
  const isProductDetailPage = currentNormalizedPath.startsWith("/product/");
  const isCartCheckoutView = currentNormalizedPath === "/cart";
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const filteredSearchHistory = searchHistory.filter((term) =>
    !normalizedSearchQuery || term.toLowerCase().includes(normalizedSearchQuery)
  );

  const resolvedBrandTitle = normalizeBrandTitle(brandText);
  const resolvedLogoUrl = String(logoUrl || "").trim() || "/logo-dai-thanh.png";
  const resolvedSearchPlaceholder = normalizeSearchPlaceholder(searchPlaceholder);

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }

    const mediaQuery = window.matchMedia("(max-width: 767px)");
    const syncViewport = () => setIsMobileViewport(mediaQuery.matches);

    syncViewport();

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", syncViewport);

      return () => mediaQuery.removeEventListener("change", syncViewport);
    }

    mediaQuery.addListener(syncViewport);

    return () => mediaQuery.removeListener(syncViewport);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") {
      return undefined;
    }

    const shouldHideFloatingContact =
      isMobileViewport && (isMobileProductsMenuOpen || isProductInfoSheetOpen);

    document.body.classList.toggle("webgom-mobile-overlay-open", shouldHideFloatingContact);

    return () => {
      document.body.classList.remove("webgom-mobile-overlay-open");
    };
  }, [isMobileProductsMenuOpen, isMobileViewport, isProductInfoSheetOpen]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    try {
      const savedHistory = JSON.parse(window.localStorage.getItem(SEARCH_HISTORY_STORAGE_KEY) || "[]");
      setSearchHistory(Array.isArray(savedHistory) ? savedHistory.filter(Boolean).slice(0, MAX_SEARCH_HISTORY_ITEMS) : []);
    } catch (error) {
      console.error("Failed to read mobile search history:", error);
      setSearchHistory([]);
    }
  }, []);

  useEffect(() => {
    if (!isMobileProductsMenuOpen) {
      return undefined;
    }

    const handlePointerDown = (event) => {
      const target = event.target;

      if (
        mobileProductsMenuRef.current?.contains(target) ||
        mobileProductsToggleRef.current?.contains(target)
      ) {
        return;
      }

      setIsMobileProductsMenuOpen(false);
    };

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setIsMobileProductsMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isMobileProductsMenuOpen]);

  useEffect(() => {
    if (!isProductInfoSheetOpen) {
      return undefined;
    }

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setProductInfoSheetDragY(0);
        setIsProductInfoSheetOpen(false);
      }
    };

    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isProductInfoSheetOpen]);

  useEffect(() => {
    setIsMobileProductsMenuOpen(false);
    setIsProductInfoSheetOpen(false);
    setProductInfoSheetDragY(0);
    setIsSearchHistoryOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!isCartCheckoutView) {
      setMobileCartFormReady(false);
      setMobileThankYouActive(false);
    }
  }, [isCartCheckoutView]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }

    const handleMobileCartStatus = (event) => {
      setMobileCartFormReady(Boolean(event?.detail?.isCheckoutFormValid));
      setMobileThankYouActive(Boolean(event?.detail?.isThankYouActive));
    };

    window.addEventListener("webgom:mobile-cart-status", handleMobileCartStatus);

    return () => {
      window.removeEventListener("webgom:mobile-cart-status", handleMobileCartStatus);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (mobileOrderNoticeTimerRef.current) {
        window.clearTimeout(mobileOrderNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isSearchHistoryOpen) {
      return undefined;
    }

    const handlePointerDown = (event) => {
      const target = event.target;

      if (
        searchHistoryRef.current?.contains(target) ||
        searchInputRef.current?.contains(target)
      ) {
        return;
      }

      setIsSearchHistoryOpen(false);
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [isSearchHistoryOpen]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const nextSearchParamsString = window.location.search.replace(/^\?/, "");
    const nextPathname = normalizePath(window.location.pathname);
    let nextCategorySlug = new URLSearchParams(nextSearchParamsString).get("category") || "";

    if (!nextCategorySlug && nextPathname.startsWith("/category/")) {
      const slugFromPath = nextPathname.replace(/^\/category\//, "").split("/")[0] || "";

      try {
        nextCategorySlug = decodeURIComponent(slugFromPath);
      } catch (error) {
        nextCategorySlug = slugFromPath;
      }
    }

    setCurrentMobileSearchParamsString(nextSearchParamsString);
    setCurrentMobileCategorySlug(nextCategorySlug);
  }, [pathname, isMobileProductsMenuOpen]);

  useEffect(() => {
    if (!isMobileViewport) {
      return;
    }

    const nextSearchQuery = new URLSearchParams(currentMobileSearchParamsString).get("search") || "";
    setSearchQuery((currentValue) => (currentValue === nextSearchQuery ? currentValue : nextSearchQuery));
  }, [isMobileViewport, currentMobileSearchParamsString]);

  useEffect(() => {
    setSelectedMobileParentId(
      getSelectedParentIdForSlug(buildMobileProductCategoryTree(productCategories), currentMobileCategorySlug)
    );
  }, [productCategories, currentMobileCategorySlug]);

  useEffect(() => {
    if (!isMobileProductsMenuOpen || !selectedMobileParentId || typeof window === "undefined") {
      return undefined;
    }

    const animationFrame = window.requestAnimationFrame(() => {
      mobileProductsListRef.current?.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    });

    return () => window.cancelAnimationFrame(animationFrame);
  }, [isMobileProductsMenuOpen, selectedMobileParentId]);

  const showMobileOrderNotice = (message) => {
    const nextMessage = String(message || "").trim();

    if (!nextMessage) {
      return;
    }

    if (mobileOrderNoticeTimerRef.current) {
      window.clearTimeout(mobileOrderNoticeTimerRef.current);
    }

    setMobileOrderNotice(nextMessage);
    mobileOrderNoticeTimerRef.current = window.setTimeout(() => {
      setMobileOrderNotice("");
    }, 3200);
  };

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }

    const handleMobileOrderNoticeEvent = (event) => {
      const nextMessage = String(event?.detail?.message || "").trim();

      if (!nextMessage) {
        return;
      }

      if (mobileOrderNoticeTimerRef.current) {
        window.clearTimeout(mobileOrderNoticeTimerRef.current);
      }

      setMobileOrderNotice(nextMessage);
      mobileOrderNoticeTimerRef.current = window.setTimeout(() => {
        setMobileOrderNotice("");
      }, 3200);
    };

    window.addEventListener("webgom:mobile-order-notice", handleMobileOrderNoticeEvent);

    return () => {
      window.removeEventListener("webgom:mobile-order-notice", handleMobileOrderNoticeEvent);
    };
  }, []);

  const persistSearchHistory = (items) => {
    setSearchHistory(items);

    if (typeof window === "undefined") {
      return;
    }

    try {
      window.localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(items));
    } catch (error) {
      console.error("Failed to persist mobile search history:", error);
    }
  };

  const saveSearchHistoryEntry = (value) => {
    const nextValue = String(value || "").trim();

    if (!nextValue) {
      return;
    }

    setSearchHistory((currentItems) => {
      const dedupedItems = [
        nextValue,
        ...currentItems.filter((item) => item.toLowerCase() !== nextValue.toLowerCase()),
      ].slice(0, MAX_SEARCH_HISTORY_ITEMS);

      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(dedupedItems));
        } catch (error) {
          console.error("Failed to persist mobile search history:", error);
        }
      }

      return dedupedItems;
    });
  };

  const clearSearchHistory = () => {
    persistSearchHistory([]);
    setIsSearchHistoryOpen(false);
  };

  const buildMobileSearchHref = (value) => {
    const nextValue = String(value || "").trim();

    if (!isMobileViewport) {
      return nextValue ? `/products?search=${encodeURIComponent(nextValue)}` : "/products";
    }

    const params = new URLSearchParams(
      typeof window !== "undefined" ? window.location.search : currentMobileSearchParamsString
    );

    params.delete("page");

    if (!nextValue) {
      params.delete("search");
      params.delete("mobile_search");

      const query = params.toString();
      return query ? `/products?${query}` : "/products";
    }

    params.set("search", nextValue);
    params.set("mobile_search", "1");

    return `/products?${params.toString()}`;
  };

  const submitSearch = (value, options = {}) => {
    const nextValue = String(value || "").trim();
    const replace = Boolean(options.replace);

    setSearchQuery(nextValue);
    setIsSearchHistoryOpen(false);
    setCurrentMobileSearchParamsString(() => {
      const href = buildMobileSearchHref(nextValue);
      const queryString = href.split("?")[1] || "";

      return queryString;
    });

    if (!nextValue) {
      router[replace ? "replace" : "push"](buildMobileSearchHref(""));
      return;
    }

    saveSearchHistoryEntry(nextValue);
    router[replace ? "replace" : "push"](buildMobileSearchHref(nextValue));
  };

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    submitSearch(searchQuery);
  };

  const handleSearchInputKeyDown = (event) => {
    if (event.nativeEvent?.isComposing || event.keyCode === 229) {
      return;
    }

    const normalizedKey = String(event.key || "").toLowerCase();
    const isSubmitKey =
      normalizedKey === "enter" ||
      normalizedKey === "search" ||
      normalizedKey === "done" ||
      normalizedKey === "go" ||
      normalizedKey === "next" ||
      event.keyCode === 13 ||
      event.which === 13;

    if (!isSubmitKey) {
      return;
    }

    event.preventDefault();
    submitSearch(event.currentTarget?.value ?? searchQuery);
  };

  const handleSearchHistorySelect = (value) => {
    submitSearch(value);
  };

  const handleSearchInputFocus = () => {
    if (isMobileViewport && searchHistory.length > 0) {
      setIsSearchHistoryOpen(true);
    }
  };

  const handleSearchInputChange = (event) => {
    const nextValue = event.target.value;
    setSearchQuery(nextValue);

    if (isMobileViewport) {
      setIsSearchHistoryOpen(searchHistory.length > 0);
    }
  };

  useEffect(() => {
    if (!isMobileViewport || currentNormalizedPath !== "/products") {
      return undefined;
    }

    const nextValue = searchQuery.trim();
    const currentSearch = new URLSearchParams(currentMobileSearchParamsString).get("search") || "";
    const shouldClearActiveSearch = !nextValue && currentSearch;
    const shouldRunQuickSearch = nextValue && nextValue !== currentSearch;

    if (!shouldClearActiveSearch && !shouldRunQuickSearch) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      submitSearch(nextValue, { replace: true });
    }, MOBILE_SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [isMobileViewport, currentNormalizedPath, searchQuery, currentMobileSearchParamsString]);

  const selectSearchInputContent = () => {
    const input = searchInputRef.current;

    if (!input || !input.value) {
      return;
    }

    input.focus();
    input.select();

    if (typeof input.setSelectionRange === "function") {
      input.setSelectionRange(0, input.value.length);
    }
  };

  const handleSearchInputDoubleClick = () => {
    selectSearchInputContent();
  };

  const handleSearchInputTouchEnd = () => {
    const currentTimestamp = Date.now();

    if (currentTimestamp - lastSearchTouchTimestampRef.current < 280) {
      selectSearchInputContent();
    }

    lastSearchTouchTimestampRef.current = currentTimestamp;
  };

  const toggleMobileProductsMenu = () => {
    setIsProductInfoSheetOpen(false);
    setProductInfoSheetDragY(0);
    setIsMobileProductsMenuOpen((currentValue) => !currentValue);
  };

  const handleMobileParentMenuClick = (parentId) => {
    setSelectedMobileParentId((currentParentId) => (currentParentId === parentId ? null : parentId));
  };

  const closeProductInfoSheet = () => {
    setProductInfoSheetDragY(0);
    setIsProductInfoSheetOpen(false);
  };

  const handleProductInfoTriggerClick = (event) => {
    event.preventDefault();
    setIsMobileProductsMenuOpen(false);
    setProductInfoSheetDragY(0);
    setIsProductInfoSheetOpen((currentValue) => !currentValue);
  };

  const handleProductInfoSectionSelect = (sectionId) => {
    const normalizedSectionId = String(sectionId || "").trim();

    if (!normalizedSectionId || typeof window === "undefined") {
      closeProductInfoSheet();
      return;
    }

    closeProductInfoSheet();

    window.setTimeout(() => {
      let requestHandled = false;

      window.dispatchEvent(
        new CustomEvent(PRODUCT_INFO_SCROLL_EVENT, {
          detail: {
            sectionId: normalizedSectionId,
            respond: () => {
              requestHandled = true;
            },
          },
        })
      );

      if (!requestHandled) {
        scrollToProductInfoSectionId(normalizedSectionId);
      }
    }, PRODUCT_INFO_SHEET_CLOSE_DELAY_MS);
  };

  const handleProductInfoItemClick = (event, item) => {
    if (item?.href) {
      closeProductInfoSheet();
      return;
    }

    event.preventDefault();
    handleProductInfoSectionSelect(item?.sectionId);
  };

  const handleProductInfoSheetPointerDown = (event) => {
    if (!isProductInfoSheetOpen) {
      return;
    }

    productInfoSheetDragRef.current = {
      pointerId: event.pointerId ?? 1,
      startY: event.clientY,
      currentY: event.clientY,
    };

    if (typeof event.currentTarget?.setPointerCapture === "function" && event.pointerId != null) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is optional for this close gesture.
      }
    }
  };

  const handleProductInfoSheetPointerMove = (event) => {
    const gesture = productInfoSheetDragRef.current;

    if (
      gesture.pointerId === null
      || (event.pointerId != null && gesture.pointerId !== event.pointerId)
    ) {
      return;
    }

    const dragY = Math.max(0, event.clientY - gesture.startY);
    gesture.currentY = event.clientY;
    setProductInfoSheetDragY(Math.min(dragY, 220));

    if (event.cancelable) {
      event.preventDefault();
    }
  };

  const finishProductInfoSheetDrag = (event) => {
    const gesture = productInfoSheetDragRef.current;

    if (
      gesture.pointerId === null
      || (event?.pointerId != null && gesture.pointerId !== event.pointerId)
    ) {
      return;
    }

    if (typeof event?.currentTarget?.releasePointerCapture === "function" && event.pointerId != null) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture may already be released.
      }
    }

    const dragY = Math.max(0, gesture.currentY - gesture.startY);
    productInfoSheetDragRef.current = {
      pointerId: null,
      startY: 0,
      currentY: 0,
    };

    if (dragY > 72) {
      closeProductInfoSheet();
      return;
    }

    setProductInfoSheetDragY(0);
  };

  const handleMobileOrderClick = (event, item) => {
    event.preventDefault();
    setIsMobileProductsMenuOpen(false);

    if (isCartCheckoutView && typeof window !== "undefined") {
      if (mobileThankYouActive) {
        let requestHandled = false;

        window.dispatchEvent(
          new CustomEvent("webgom:thank-you-download-request", {
            detail: {
              source: "mobile-bottom-order",
              respond: () => {
                requestHandled = true;
              },
            },
          })
        );

        if (requestHandled) {
          return;
        }

        showMobileOrderNotice("Vui lòng chờ tải xong trang cảm ơn rồi thử lại.");
        return;
      }

      let requestHandled = false;
      let requestMessage = "";
      let shouldShowNotice = false;

      window.dispatchEvent(
        new CustomEvent("webgom:mobile-cart-confirm-request", {
          detail: {
            source: "mobile-bottom-order",
            respond: (payload = {}) => {
              requestHandled = true;
              requestMessage = String(payload.message || "").trim();
              shouldShowNotice = Boolean(requestMessage) && payload.showNotice !== false;
            },
          },
        })
      );

      if (requestHandled) {
        if (shouldShowNotice) {
          showMobileOrderNotice(requestMessage);
        }
        return;
      }

      showMobileOrderNotice("Vui lòng chờ tải xong trang thanh toán rồi thử lại.");
      return;
    }

    if (isProductDetailPage && typeof window !== "undefined") {
      let requestHandled = false;
      let requestSucceeded = false;
      let requestMessage = "";

      window.dispatchEvent(
        new CustomEvent("webgom:mobile-order-request", {
          detail: {
            source: "mobile-bottom-order",
            respond: (payload = {}) => {
              requestHandled = true;
              requestSucceeded = Boolean(payload.success);
              requestMessage = String(payload.message || "").trim();
            },
          },
        })
      );

      if (requestHandled) {
        if (!requestSucceeded) {
          showMobileOrderNotice(requestMessage || "Vui lòng chọn đầy đủ thông tin sản phẩm trước khi đặt hàng.");
        }
        return;
      }

      showMobileOrderNotice("Vui lòng chờ tải xong thông tin sản phẩm rồi thử lại.");
      return;
    }

    router.push(item?.href || "/cart");
  };

  return (
    <>
      <header className="site-header">
        <div className="container header-content">
        <Link
          href={HOME_PATH}
          className="logo-section"
          aria-label={resolvedBrandTitle}
        >
          <span className="logo-img-box">
            <Image
              src={resolvedLogoUrl}
              alt={resolvedBrandTitle}
              className="logo-img"
              width={56}
              height={56}
              sizes="56px"
 
            />
          </span>
        </Link>

        {!isMobileViewport && (
          <nav className="main-nav">
            <ul className="nav-list">
              {navigationItems.map((item) => (
                  <li key={item.id || item.url || item.link} className="nav-item">
                    {renderNavLink(item)}
                  </li>
                ))}
            </ul>
          </nav>
        )}

        <div className="actions-section">
          <form className="search-bar" ref={searchHistoryRef} role="search" onSubmit={handleSearchSubmit}>
            <button type="submit" className="search-icon" aria-label="Tìm kiếm sản phẩm">
              <span className="material-symbols-outlined">search</span>
            </button>
            <input
              ref={searchInputRef}
              type="search"
              placeholder={resolvedSearchPlaceholder}
              value={searchQuery}
              onChange={handleSearchInputChange}
              onFocus={handleSearchInputFocus}
              onKeyDown={handleSearchInputKeyDown}
              onDoubleClick={handleSearchInputDoubleClick}
              onTouchEnd={handleSearchInputTouchEnd}
              className="search-input"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
            />
            {isMobileViewport && isSearchHistoryOpen && filteredSearchHistory.length > 0 ? (
              <div className="search-history-panel" role="dialog" aria-label="Lịch sử tìm kiếm">
                <div className="search-history-header">
                  <span className="search-history-title">Lịch sử tìm kiếm</span>
                  <button type="button" className="search-history-clear" onClick={clearSearchHistory}>
                    Xóa
                  </button>
                </div>
                <div className="search-history-list">
                  {filteredSearchHistory.map((term) => (
                    <button
                      key={term}
                      type="button"
                      className="search-history-item"
                      onClick={() => handleSearchHistorySelect(term)}
                    >
                      <span className="material-symbols-outlined search-history-item__icon">history</span>
                      <span className="search-history-item__label">{term}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </form>

          {COMMERCE_ENABLED ? (
          <Link
            href="/cart"
            className="cart-action"
            aria-label={`Giỏ hàng, có ${cartCount} sản phẩm`}
          >
            <span className="cart-icon-wrap">
              <span
                key={`cart-icon-${cartCount}`}
                className={`material-symbols-outlined cart-icon ${cartCount > 0 ? "cart-icon-bounce" : ""}`}
              >
                shopping_cart
              </span>
              {cartCount > 0 && (
                <span
                  key={`cart-badge-${cartCount}`}
                  className={`cart-badge ${cartCount > 99 ? "cart-badge-wide" : ""}`}
                  suppressHydrationWarning
                >
                  {cartBadgeLabel}
                </span>
              )}
            </span>
            {!isMobileViewport && (
              <div className="cart-text">
                <span className="cart-title">{"Gi\u1ecf h\u00e0ng"}</span>
                <span className="cart-subtitle">
                  {"C\u00f3"}{" "}
                  <strong
                    key={`cart-count-${cartCount}`}
                    className={cartCount > 0 ? "bounce-text" : undefined}
                    suppressHydrationWarning
                  >
                    {cartCount}
                  </strong>{" "}
                  {"s\u1ea3n ph\u1ea9m"}
                </span>
              </div>
            )}
          </Link>
          ) : null}
        </div>
        </div>

      </header>

      {mobileMenuItems.length > 0 && (
        <>
          {isMobileProductsMenuOpen && (
            <button
              className="mobile-products-backdrop"
              type="button"
              aria-label="Dong danh muc san pham"
              onClick={() => setIsMobileProductsMenuOpen(false)}
            />
          )}

          {mobileProductCategoryTree.length > 0 && (
            <div
              id="mobile-products-sheet"
              ref={mobileProductsMenuRef}
              className={`mobile-products-sheet ${isMobileProductsMenuOpen ? "mobile-products-sheet-open" : ""}`}
              aria-hidden={!isMobileProductsMenuOpen}
            >
              <div className="mobile-products-sheet__header">
                <div className="mobile-products-sheet__title-group">
                  <h3 className="mobile-products-sheet__title">Danh mục sản phẩm</h3>
                </div>
                <button
                  type="button"
                  className="mobile-products-sheet__close"
                  aria-label="Dong danh muc san pham"
                  onClick={() => setIsMobileProductsMenuOpen(false)}
                >
                  <span className="material-symbols-outlined">close</span>
                </button>
              </div>

              <div ref={mobileProductsListRef} className="mobile-products-sheet__list">
                {orderedMobileProductCategories.map((category) => {
                  const hasChildren = Array.isArray(category.children) && category.children.length > 0;
                  const isExpanded = hasChildren && category._nodeKey === selectedMobileParentId;
                  const isBranchActive = branchContainsSlug(category, currentMobileCategorySlug);
                  const flattenedChildren = hasChildren ? flattenCategoryBranch(category.children) : [];

                  const categoryLogo = (
                    <span
                      className={`mobile-products-link__logo ${
                        category.logoUrl ? "mobile-products-link__logo-has-image" : ""
                      }`}
                      aria-hidden="true"
                    >
                      {category.logoUrl ? (
                        <Image
                          src={category.logoUrl}
                          alt=""
                          width={28}
                          height={28}
                          sizes="28px"
                          className="mobile-products-link__logo-image"
                          unoptimized
 
                        />
                      ) : (
                        <span className="mobile-products-link__logo-fallback">
                          {(category.name || "?").trim().charAt(0).toLocaleUpperCase("vi-VN")}
                        </span>
                      )}
                    </span>
                  );

                  if (!hasChildren) {
                    return (
                      <Link
                        key={category._nodeKey}
                        href={`/products?category=${category.slug}`}
                        className={`mobile-products-link ${
                          currentMobileCategorySlug === category.slug ? "mobile-products-link-active" : ""
                        }`}
                        onClick={() => setIsMobileProductsMenuOpen(false)}
                      >
                        <span className="mobile-products-link__main">
                          {categoryLogo}
                          <span className="mobile-products-link__name">{category.name}</span>
                        </span>
                      </Link>
                    );
                  }

                  return (
                    <div key={category._nodeKey} className="mobile-products-group">
                      <button
                        type="button"
                        className={`mobile-products-link mobile-products-link-button ${
                          isExpanded || isBranchActive ? "mobile-products-link-active" : ""
                        }`}
                        onClick={() => handleMobileParentMenuClick(category._nodeKey)}
                        aria-expanded={isExpanded}
                      >
                        <span className="mobile-products-link__main">
                          {categoryLogo}
                          <span className="mobile-products-link__name">{category.name}</span>
                        </span>
                        <span className="mobile-products-link__meta mobile-products-link__meta-parent">
                          <span
                            className={`material-symbols-outlined mobile-products-link__arrow ${
                              isExpanded ? "mobile-products-link__arrow-open" : ""
                            }`}
                          >
                            expand_more
                          </span>
                        </span>
                      </button>

                      {isExpanded ? (
                        <div className="mobile-products-children">
                          {flattenedChildren.map((childCategory) => (
                            <Link
                              key={childCategory._nodeKey}
                              href={`/products?category=${childCategory.slug}`}
                              className={`mobile-products-link mobile-products-link-child ${
                                currentMobileCategorySlug === childCategory.slug ? "mobile-products-link-active" : ""
                              }`}
                              onClick={() => setIsMobileProductsMenuOpen(false)}
                              style={{ paddingLeft: `${12 + (childCategory.level * 12)}px` }}
                            >
                              <span className="mobile-products-link__main">
                                <span className="mobile-products-link__name">{childCategory.name}</span>
                              </span>
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {isProductDetailPage ? (
            <>
              <button
                type="button"
                className={`mobile-product-info-backdrop ${
                  isProductInfoSheetOpen ? "mobile-product-info-backdrop-open" : ""
                }`}
                aria-label="Dong menu thong tin san pham"
                onClick={closeProductInfoSheet}
              />

              <div
                id="mobile-product-info-sheet"
                ref={productInfoSheetRef}
                className={`mobile-product-info-sheet ${
                  isProductInfoSheetOpen ? "mobile-product-info-sheet-open" : ""
                }`}
                aria-hidden={!isProductInfoSheetOpen}
                style={
                  productInfoSheetDragY > 0
                    ? { "--product-info-sheet-drag-y": `${productInfoSheetDragY}px` }
                    : undefined
                }
              >
                <div className="mobile-product-info-sheet__panel" role="dialog" aria-modal="true" aria-label="Thong tin san pham">
                  <div
                    className="mobile-product-info-sheet__drag-zone"
                    onPointerDown={handleProductInfoSheetPointerDown}
                    onPointerMove={handleProductInfoSheetPointerMove}
                    onPointerUp={finishProductInfoSheetDrag}
                    onPointerCancel={finishProductInfoSheetDrag}
                  >
                    <span className="mobile-product-info-sheet__handle" aria-hidden="true" />
                  </div>

                  <div className="mobile-product-info-sheet__header">
                    <div className="mobile-product-info-sheet__title-group">
                      <h3 className="mobile-product-info-sheet__title">{"Th\u00f4ng tin s\u1ea3n ph\u1ea9m"}</h3>
                    </div>
                    <button
                      type="button"
                      className="mobile-product-info-sheet__close"
                      aria-label="Dong menu thong tin san pham"
                      onClick={closeProductInfoSheet}
                    >
                      <span className="material-symbols-outlined">close</span>
                    </button>
                  </div>

                  <div className="mobile-product-info-sheet__list">
                    {PRODUCT_INFO_MENU_ITEMS.map((item) => {
                      const itemContent = (
                        <>
                          <span className="mobile-product-info-sheet__icon" aria-hidden="true">
                            <span className="material-symbols-outlined">{item.icon}</span>
                          </span>
                          <span className="mobile-product-info-sheet__label">{item.label}</span>
                          <span className="mobile-product-info-sheet__arrow" aria-hidden="true">
                            <span className="material-symbols-outlined">
                              {item.href ? "open_in_new" : "south"}
                            </span>
                          </span>
                        </>
                      );

                      if (item.href) {
                        return (
                          <a
                            key={item.id}
                            href={item.href}
                            className="mobile-product-info-sheet__item"
                            onClick={(event) => handleProductInfoItemClick(event, item)}
                          >
                            {itemContent}
                          </a>
                        );
                      }

                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="mobile-product-info-sheet__item"
                          onClick={(event) => handleProductInfoItemClick(event, item)}
                        >
                          {itemContent}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </>
          ) : null}

          {mobileOrderNotice ? (
            <div className="mobile-bottom-order-toast" role="status" aria-live="polite">
              {mobileOrderNotice}
            </div>
          ) : null}

          <nav className="mobile-bottom-nav" aria-label="Dieu huong nhanh tren di dong">
            <div className="mobile-bottom-nav__inner" style={{ gridTemplateColumns: "repeat(" + mobileMenuItems.length + ", minmax(0, 1fr))" }}>
              {mobileMenuItems.map((item) => {
                const isProductsTrigger = item.id === "header-default-products" || item.shortLabel === "Sản phẩm";
                const isProductInfoItem = isProductDetailPage && item.role === "about";
                const isOrderItem = item.id === MOBILE_ORDER_ITEM.id;
                const isOrderSaveMode = isOrderItem && isCartCheckoutView && mobileThankYouActive;
                const isOrderEntryMode = isOrderItem && isCartCheckoutView && !mobileThankYouActive && !mobileCartFormReady;
                const isOrderConfirmMode = isOrderItem && isCartCheckoutView && !mobileThankYouActive && mobileCartFormReady;
                const isActive = isProductInfoItem
                  ? isProductInfoSheetOpen
                  : isProductsTrigger
                    ? isMobileProductsMenuOpen || isMobileMenuItemActive(pathname, item)
                    : isMobileMenuItemActive(pathname, item);
                const className = [
                  "mobile-bottom-item",
                  isActive ? "mobile-bottom-item-active" : "",
                  isProductsTrigger ? "mobile-bottom-item-products" : "",
                  isProductInfoItem ? "mobile-bottom-item-info" : "",
                  isOrderItem ? "mobile-bottom-item-order" : "",
                  isOrderEntryMode ? "mobile-bottom-item-order-entry" : "",
                  isOrderConfirmMode ? "mobile-bottom-item-order-confirm" : "",
                  isOrderSaveMode ? "mobile-bottom-item-order-save mobile-bottom-item-order-confirm" : "",
                ].filter(Boolean).join(" ");
                const itemTitle = isOrderSaveMode
                  ? "Lưu ảnh"
                  : isOrderEntryMode
                  ? "Địa chỉ nhận hàng"
                  : isOrderConfirmMode
                    ? "Xác nhận đơn hàng"
                    : isProductInfoItem
                      ? "Th\u00f4ng tin"
                      : item.title;
                const itemLabelLines = isOrderSaveMode
                  ? ["Lưu", "ảnh"]
                  : isOrderEntryMode
                  ? ["Địa chỉ", "nhận hàng"]
                  : isOrderConfirmMode
                    ? ["Xác nhận", "đơn hàng"]
                    : isProductInfoItem
                      ? getMobileBottomLabelLines("Th\u00f4ng tin")
                      : getMobileBottomLabelLines(item.shortLabel);
                const displayedItemLabelLines = isOrderSaveMode
                  ? ["Lưu ảnh", "đơn hàng"]
                  : itemLabelLines;

                const shouldShowMobileCartBadge = item.id === MOBILE_CART_ITEM.id && cartCount > 0;

                const content = (
                  <span className="mobile-bottom-item__content">
                    <span
                      className={`mobile-bottom-item__icon-wrap ${
                        isActive ? "mobile-bottom-item__icon-wrap-active" : ""
                      }`}
                    >
                      <span
                        className={`material-symbols-outlined mobile-bottom-item__icon ${
                          isActive ? "mobile-bottom-item__icon-active" : ""
                        }`}
                      >
                        {isOrderSaveMode ? "download" : item.icon}
                      </span>
                      {shouldShowMobileCartBadge ? (
                        <span
                          className={`mobile-bottom-item__badge ${cartCount > 99 ? "mobile-bottom-item__badge-wide" : ""}`}
                          suppressHydrationWarning
                        >
                          {cartBadgeLabel}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={`mobile-bottom-item__label-wrap ${
                        displayedItemLabelLines.length > 1 ? "mobile-bottom-item__label-wrap-multiline" : ""
                      }`}
                    >
                      <span
                        className={`mobile-bottom-item__label ${
                          displayedItemLabelLines.length > 1 ? "mobile-bottom-item__label-multiline" : ""
                        }`}
                      >
                        {displayedItemLabelLines.map((line, index) => (
                          <span
                            key={`${item.id}-label-${index}`}
                            className="mobile-bottom-item__label-line"
                          >
                            {line}
                          </span>
                        ))}
                      </span>
                    </span>
                  </span>
                );

                if (isProductsTrigger && mobileProductCategoryTree.length > 0) {
                  return (
                    <button
                      key={item.id}
                      ref={mobileProductsToggleRef}
                      type="button"
                      className={`${className} mobile-bottom-item-button`}
                      title={itemTitle}
                      aria-expanded={isMobileProductsMenuOpen}
                      aria-controls="mobile-products-sheet"
                      onClick={toggleMobileProductsMenu}
                    >
                      {content}
                    </button>
                  );
                }

                if (isProductInfoItem) {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`${className} mobile-bottom-item-button`}
                      title={itemTitle}
                      aria-expanded={isProductInfoSheetOpen}
                      aria-controls="mobile-product-info-sheet"
                      onClick={handleProductInfoTriggerClick}
                    >
                      {content}
                    </button>
                  );
                }

                if (isOrderItem) {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`${className} mobile-bottom-item-button`}
                      title={itemTitle}
                      aria-current={isActive ? "page" : undefined}
                      onClick={(event) => handleMobileOrderClick(event, item)}
                    >
                      {content}
                    </button>
                  );
                }

                if (isExternalUrl(item.href)) {
                  return (
                    <a
                      key={item.id}
                      href={item.href}
                      className={className}
                      title={itemTitle}
                      aria-current={isActive ? "page" : undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {content}
                    </a>
                  );
                }

                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    className={className}
                    title={itemTitle}
                    aria-current={isActive ? "page" : undefined}
                  >
                    {content}
                  </Link>
                );
              })}
            </div>
          </nav>
        </>
      )}

      <style jsx>{`
        .site-header {
          background: rgba(255, 255, 255, 0.92);
          backdrop-filter: blur(16px);
          border-bottom: 1px solid rgba(197, 160, 89, 0.16);
          min-height: 78px;
          padding: 0 clamp(16px, 2.2vw, 24px);
          display: flex;
          align-items: center;
          box-shadow: 0 10px 24px rgba(15, 23, 42, 0.04);
          position: sticky;
          top: 0;
          z-index: 1000;
        }

        .header-content {
          display: flex;
          align-items: center;
          justify-content: space-between;
          width: 100%;
          min-height: 78px;
          gap: clamp(0.75rem, 1.8vw, 1.5rem);
        }

        .logo-section {
          --brand-logo-size: 56px;
          display: flex;
          align-items: center;
          text-decoration: none;
          color: inherit;
          flex-shrink: 0;
        }

        .logo-img-box {
          width: var(--brand-logo-size);
          height: var(--brand-logo-size);
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          flex-shrink: 0;
          background: linear-gradient(180deg, #ffffff 0%, #f9f3ea 100%);
          border: 1px solid rgba(197, 160, 89, 0.18);
          border-radius: 12px;
          box-shadow: 0 8px 18px rgba(27, 44, 78, 0.08);
          transition: transform 0.25s ease, box-shadow 0.25s ease;
        }

        .logo-img {
          width: 100%;
          height: 100%;
          object-fit: contain;
        }

        .logo-section:hover .logo-img-box {
          transform: translateY(-1px);
          box-shadow: 0 10px 22px rgba(27, 44, 78, 0.12);
        }

        .main-nav {
          flex: 1;
          min-width: 0;
        }

        .nav-list {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          list-style: none;
          gap: clamp(1rem, 1.3vw, 1.5rem);
          margin: 0;
          padding: 0;
        }

        .nav-link {
          font-size: 16px;
          font-weight: 800;
          color: #1a2c4e;
          text-decoration: none;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          transition: color 0.2s;
          white-space: nowrap;
        }

        .nav-link:hover {
          color: var(--accent);
        }

        .actions-section {
          display: flex;
          align-items: center;
          gap: clamp(0.85rem, 1.4vw, 1.5rem);
          flex-shrink: 0;
          min-width: 0;
        }

        .search-bar {
          position: relative;
          display: flex;
          align-items: center;
          min-width: 0;
          min-height: 46px;
        }

        .search-icon {
          position: absolute;
          left: 14px;
          top: 50%;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          padding: 0;
          border: 0;
          background: transparent;
          color: #94a3b8;
          cursor: pointer;
          transform: translateY(-50%);
        }

        .search-icon .material-symbols-outlined {
          font-size: 20px !important;
          line-height: 1;
        }

        .search-input {
          background-color: #f1f5f9;
          border: none;
          border-radius: 999px;
          box-sizing: border-box;
          height: 46px;
          min-height: 46px;
          padding: 0 18px 0 46px;
          width: clamp(320px, 29vw, 420px);
          font-size: 15px;
          line-height: 1.35;
          color: #1f2937;
          appearance: none;
          -webkit-appearance: none;
          outline: none;
          transition: background-color 0.3s ease;
          min-width: 0;
        }

        .search-input::placeholder {
          color: #94a3b8;
          opacity: 1;
          font-size: 15px;
          line-height: 1.35;
        }

        .search-input:focus {
          width: clamp(320px, 29vw, 420px);
          background-color: #e2e8f0;
        }

        .search-history-panel {
          position: absolute;
          top: calc(100% + 10px);
          left: 0;
          right: 0;
          z-index: 1200;
          padding: 0.75rem;
          border: 1px solid rgba(197, 160, 89, 0.16);
          border-radius: 16px;
          background: rgba(255, 255, 255, 0.98);
          backdrop-filter: blur(18px);
          box-shadow: 0 18px 36px rgba(15, 23, 42, 0.14);
        }

        .search-history-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 0.75rem;
          margin-bottom: 0.6rem;
        }

        .search-history-title {
          color: #1a2c4e;
          font-size: 12px;
          font-weight: 800;
        }

        .search-history-clear {
          border: 0;
          background: transparent;
          color: #b9883c;
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
          padding: 0;
        }

        .search-history-list {
          display: flex;
          flex-direction: column;
          gap: 0.45rem;
        }

        .search-history-item {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 0.6rem;
          padding: 0.7rem 0.8rem;
          border: 1px solid rgba(226, 232, 240, 0.95);
          border-radius: 12px;
          background: linear-gradient(180deg, #ffffff 0%, #fbfdff 100%);
          color: #1f2a44;
          text-align: left;
          box-shadow: 0 6px 14px rgba(15, 23, 42, 0.05);
          transition: border-color 160ms ease, background-color 160ms ease, transform 160ms ease;
        }

        .search-history-item:active {
          transform: scale(0.985);
        }

        .search-history-item__icon {
          color: #b9883c;
          font-size: 16px !important;
          flex-shrink: 0;
        }

        .search-history-item__label {
          min-width: 0;
          overflow: hidden;
          color: #1f2a44;
          font-size: 12px;
          font-weight: 700;
          line-height: 1.35;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .cart-action {
          position: relative;
          display: flex;
          align-items: center;
          gap: 0.5rem;
          text-decoration: none;
          color: inherit;
          flex-shrink: 0;
        }

        .cart-icon {
          font-size: 32px;
          color: #1a2c4e;
          margin-right: 0;
        }

        .cart-icon-wrap {
          position: relative;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }

        .cart-badge {
          position: absolute;
          top: -6px;
          right: -10px;
          min-width: 18px;
          height: 18px;
          padding: 0 5px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border-radius: 999px;
          border: 2px solid rgba(255, 255, 255, 0.96);
          background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
          color: #fff;
          font-size: 10px;
          font-weight: 800;
          line-height: 1;
          letter-spacing: -0.02em;
          box-shadow: 0 6px 14px rgba(220, 38, 38, 0.24);
          animation: badgePop 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
        }

        .cart-badge-wide {
          min-width: 24px;
          padding: 0 6px;
        }

        .cart-text {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          line-height: 1.1;
        }

        .cart-title {
          display: block;
          color: #3b82f6;
          font-weight: 700;
          font-size: 15px;
          line-height: 1.2;
          white-space: nowrap;
        }

        .cart-subtitle {
          display: block;
          color: #64748b;
          font-size: 13px;
          white-space: nowrap;
          margin-top: 2px;
        }

        .bounce-text {
          display: inline-block;
          animation: badgeBounce 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
        }

        .cart-icon-bounce {
          animation: cartShake 0.4s ease-in-out;
        }

        @keyframes badgeBounce {
          0% {
            transform: scale(1);
          }

          50% {
            transform: scale(1.4);
          }

          100% {
            transform: scale(1);
          }
        }

        @keyframes badgePop {
          0% {
            transform: scale(0.72);
            opacity: 0.72;
          }

          72% {
            transform: scale(1.12);
            opacity: 1;
          }

          100% {
            transform: scale(1);
            opacity: 1;
          }
        }

        @keyframes cartShake {
          0% {
            transform: rotate(0deg) scale(1);
          }

          25% {
            transform: rotate(-15deg) scale(1.2);
          }

          50% {
            transform: rotate(15deg) scale(1.2);
          }

          75% {
            transform: rotate(-5deg) scale(1.1);
          }

          100% {
            transform: rotate(0deg) scale(1);
          }
        }

        @media (max-width: 1024px) {
          .main-nav {
            display: none;
          }

          .header-content {
            gap: 1rem;
          }

          .search-input {
            width: clamp(160px, 32vw, 220px);
          }

          .search-input:focus {
            width: clamp(160px, 32vw, 220px);
          }
        }

        @media (max-width: 768px) {
          .site-header {
            position: relative;
            top: auto;
            z-index: auto;
            min-height: 60px;
            padding: 0 12px;
          }

          .header-content {
            min-height: 60px;
            height: 100%;
            flex-wrap: nowrap;
            padding-left: 0.25rem;
            padding-right: 1rem;
          }

          .logo-section {
            --brand-logo-size: 50px;
          }

          .actions-section {
            flex: 1 1 auto;
            min-width: 0;
            gap: 0.75rem;
          }

          .search-bar {
            flex: 1 1 auto;
            min-width: 0;
            min-height: 40px;
            height: 40px;
          }

          .search-icon {
            left: 12px;
            width: 18px;
            height: 18px;
          }

          .search-icon .material-symbols-outlined {
            font-size: 18px !important;
          }

          .search-input,
          .search-input:focus {
            width: 100%;
            min-width: 0;
            height: 40px;
            min-height: 40px;
            padding: 0 14px 0 40px;
            border-radius: 999px;
            font-size: 14px;
            line-height: 1.2;
          }

          .cart-subtitle {
            display: none;
          }
        }

        @media (max-width: 640px) {
          .site-header {
            min-height: 60px;
            padding: 0 12px;
          }

          .header-content {
            min-height: 60px;
            height: 100%;
            flex-wrap: nowrap;
            gap: 0.625rem;
            padding-left: 0.125rem;
            padding-right: 1rem;
          }

          .logo-section {
            --brand-logo-size: 42px;
            flex: 0 0 auto;
          }

          .actions-section {
            flex: 1 1 auto;
            width: auto;
            justify-content: flex-end;
            min-width: 0;
            gap: 0.625rem;
          }

          .search-bar {
            flex: 1 1 auto;
            min-width: 0;
          }

          .search-input,
          .search-input:focus {
            width: 100%;
            min-width: 0;
            height: 40px;
            min-height: 40px;
            padding: 0 14px 0 40px;
            font-size: 14px;
          }

          .cart-text {
            display: none;
          }

          .cart-action {
            flex: 0 0 auto;
          }

          .cart-icon {
            font-size: 29px;
          }

          .cart-badge {
            top: -5px;
            right: -8px;
            min-width: 17px;
            height: 17px;
            padding: 0 4px;
            font-size: 9px;
          }

          .cart-badge-wide {
            min-width: 22px;
            padding: 0 5px;
          }
        }

        @media (max-width: 420px) {
          .site-header {
            min-height: 60px;
            padding: 0 10px;
          }

          .header-content {
            min-height: 60px;
            height: 100%;
            gap: 0.5rem;
            padding-left: 0;
            padding-right: 1rem;
          }

          .logo-section {
            --brand-logo-size: 38px;
          }

          .logo-img-box {
            border-radius: 10px;
          }

          .actions-section {
            gap: 0.5rem;
          }

          .search-input,
          .search-input:focus {
            padding: 0 12px 0 38px;
          }

          .search-icon {
            left: 12px;
          }

          .search-icon .material-symbols-outlined {
            font-size: 18px !important;
          }

          .cart-icon {
            font-size: 27px;
          }

          .cart-badge {
            right: -7px;
          }
        }
      `}</style>
      <style jsx>{`
        .mobile-products-backdrop,
        .mobile-products-sheet,
        .mobile-product-info-backdrop,
        .mobile-product-info-sheet {
          display: none;
        }

        .mobile-bottom-nav {
          display: none;
        }

        @media (max-width: 767px) {
          .mobile-products-backdrop {
            position: fixed;
            inset: 0;
            z-index: 993;
            display: block;
            border: 0;
            background: rgba(15, 23, 42, 0.08);
            padding: 0;
            cursor: default;
          }

          .mobile-products-sheet {
            position: fixed;
            left: 12px;
            right: auto;
            bottom: calc(env(safe-area-inset-bottom, 0px) + 86px);
            z-index: 996;
            display: block;
            width: max-content;
            min-width: min(320px, calc(100vw - 24px));
            max-width: calc(100vw - 24px);
            padding: 12px;
            border: 1px solid rgba(197, 160, 89, 0.18);
            border-radius: 18px;
            background: rgba(255, 255, 255, 0.98);
            backdrop-filter: blur(20px);
            box-shadow: 0 18px 45px rgba(15, 23, 42, 0.16);
            overflow: hidden;
            opacity: 0;
            visibility: hidden;
            transform: translateY(16px) scale(0.98);
            pointer-events: none;
            transition:
              opacity 180ms ease,
              transform 220ms ease;
          }

          .mobile-products-sheet,
          .mobile-products-sheet * {
            pointer-events: none;
          }

          .mobile-products-sheet-open {
            opacity: 1;
            visibility: visible;
            transform: translateY(0) scale(1);
            pointer-events: auto;
          }

          .mobile-products-sheet-open,
          .mobile-products-sheet-open * {
            pointer-events: auto;
          }

          .mobile-products-sheet__header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            min-width: 100%;
            padding-bottom: 10px;
            border-bottom: 1px solid rgba(226, 232, 240, 0.9);
          }

          .mobile-products-sheet__title-group {
            min-width: 0;
            flex: 1;
          }

          .mobile-products-sheet__title {
            margin: 0;
            color: #1a2c4e;
            font-size: 16px;
            font-weight: 800;
            line-height: 1.25;
          }

          .mobile-products-sheet__close {
            width: 34px;
            height: 34px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border: 1px solid rgba(226, 232, 240, 0.9);
            border-radius: 999px;
            background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
            color: #334155;
            flex-shrink: 0;
            box-shadow: 0 6px 14px rgba(15, 23, 42, 0.08);
          }

          .mobile-products-sheet__close :global(.material-symbols-outlined) {
            font-size: 18px !important;
          }

          .mobile-products-sheet__list {
            display: flex;
            flex-direction: column;
            gap: 8px;
            width: max-content;
            min-width: 100%;
            margin-top: 12px;
            max-height: min(52vh, 340px);
            overflow-y: auto;
            overscroll-behavior: contain;
            padding-right: 4px;
            scrollbar-width: thin;
          }

          .mobile-products-link {
            width: max-content;
            min-width: 100%;
            box-sizing: border-box;
            min-height: 48px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 10px 12px;
            border-radius: 14px;
            border: 1px solid rgba(226, 232, 240, 0.95);
            background: linear-gradient(180deg, #ffffff 0%, #fbfdff 100%);
            color: #1f2a44;
            text-decoration: none;
            box-shadow:
              0 8px 18px rgba(15, 23, 42, 0.06),
              inset 0 1px 0 rgba(255, 255, 255, 0.9);
            transition:
              background-color 180ms ease,
              color 180ms ease,
              border-color 180ms ease,
              box-shadow 180ms ease,
              transform 180ms ease;
          }

          .mobile-products-link:hover,
          .mobile-products-link:focus-visible {
            color: #132544;
            border-color: rgba(197, 160, 89, 0.28);
            box-shadow:
              0 10px 20px rgba(15, 23, 42, 0.08),
              inset 0 1px 0 rgba(255, 255, 255, 0.9);
            outline: none;
          }

          .mobile-products-link:active {
            transform: scale(0.985);
          }

          .mobile-products-group {
            display: flex;
            flex-direction: column;
            gap: 6px;
            width: max-content;
            min-width: 100%;
          }

          .mobile-products-link-button {
            appearance: none;
            -webkit-appearance: none;
            text-align: left;
            cursor: pointer;
            font: inherit;
          }

          .mobile-products-link-button .mobile-products-link__main {
            display: grid;
            grid-template-columns: auto minmax(0, 1fr);
            align-items: center;
            column-gap: 10px;
            min-width: 0;
          }

          .mobile-products-link-button .mobile-products-link__name {
            flex: 1 1 auto;
            min-width: 0;
            color: #132544;
            font-weight: 800;
            line-height: 1.32;
            white-space: normal;
            overflow-wrap: anywhere;
          }

          .mobile-products-children {
            display: flex;
            flex-direction: column;
            gap: 6px;
            margin-left: 12px;
            padding-left: 10px;
            border-left: 2px solid rgba(197, 160, 89, 0.18);
          }

          .mobile-products-link-child {
            min-height: 44px;
            padding-top: 9px;
            padding-bottom: 9px;
            background: #fcfaf7;
            box-shadow:
              0 4px 12px rgba(15, 23, 42, 0.04),
              inset 0 1px 0 rgba(255, 255, 255, 0.88);
          }

          .mobile-products-link-child .mobile-products-link__main {
            gap: 0;
          }

          .mobile-products-link-active {
            background: linear-gradient(180deg, rgba(248, 243, 233, 0.94) 0%, rgba(255, 255, 255, 0.98) 100%);
            color: #1a2c4e;
            border-color: rgba(197, 160, 89, 0.28);
            box-shadow:
              0 12px 24px rgba(197, 160, 89, 0.12),
              inset 0 0 0 1px rgba(197, 160, 89, 0.18);
          }

          .mobile-products-link__main {
            min-width: 0;
            display: inline-flex;
            align-items: center;
            gap: 10px;
            flex: 1 1 auto;
          }

          .mobile-products-link__meta {
            display: inline-flex;
            align-items: center;
            justify-content: flex-end;
            gap: 8px;
            flex: 0 0 auto;
            align-self: center;
            white-space: nowrap;
          }

          .mobile-products-link__meta-parent {
            justify-content: center;
            flex: 0 0 24px;
            width: 24px;
            min-width: 24px;
            height: 24px;
            gap: 0;
            margin-left: auto;
          }

          .mobile-products-link__logo {
            width: 26px;
            height: 26px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex: 0 0 26px;
            overflow: hidden;
            border: 1px solid rgba(197, 160, 89, 0.16);
            border-radius: 9px;
            background: linear-gradient(180deg, #fffdfa 0%, #f7efe2 100%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.92);
          }

          .mobile-products-link__logo-has-image {
            background: #ffffff;
          }

          .mobile-products-link__logo-generic :global(.material-symbols-outlined) {
            font-size: 15px !important;
            color: #9b7330;
          }

          .mobile-products-link__logo-image {
            width: 100%;
            height: 100%;
            display: block;
            object-fit: contain;
          }

          .mobile-products-link__logo-fallback {
            color: #9b7330;
            font-size: 11px;
            font-weight: 800;
            line-height: 1;
            text-transform: uppercase;
          }

          .mobile-products-link__name {
            display: flex;
            align-items: center;
            min-height: 24px;
            font-size: 14px;
            font-weight: 700;
            line-height: 1.3;
            white-space: nowrap;
            flex: 0 0 auto;
            overflow: visible;
            text-overflow: clip;
          }

          .mobile-products-link-child .mobile-products-link__name {
            white-space: nowrap;
            overflow: visible;
            text-overflow: clip;
          }

          .mobile-products-link__arrow {
            width: 24px;
            height: 24px;
            display: grid;
            place-items: center;
            border-radius: 999px;
            background: rgba(197, 160, 89, 0.12);
            color: #946d26;
            font-size: 15px !important;
            flex-shrink: 0;
            padding: 0;
            line-height: 1;
            text-align: center;
            overflow: hidden;
            transition: transform 180ms ease, background-color 180ms ease;
          }

          .mobile-products-link__arrow-open {
            transform: rotate(180deg);
          }

          .mobile-products-link-active .mobile-products-link__arrow {
            background: rgba(197, 160, 89, 0.16);
            color: #8f6724;
            border-color: rgba(197, 160, 89, 0.24);
          }

          .mobile-product-info-backdrop {
            position: fixed;
            inset: 0;
            z-index: 1198;
            display: block;
            border: 0;
            background: rgba(15, 23, 42, 0.38);
            backdrop-filter: blur(3px);
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            transition:
              opacity 180ms ease,
              visibility 180ms ease;
          }

          .mobile-product-info-backdrop-open {
            opacity: 1;
            visibility: visible;
            pointer-events: auto;
          }

          .mobile-product-info-sheet {
            position: fixed;
            left: 0;
            right: 0;
            bottom: 0;
            z-index: 1199;
            display: flex;
            justify-content: center;
            padding: 0 10px calc(env(safe-area-inset-bottom, 0px) + 6px);
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            transform: translateY(calc(100% + 16px));
            transition:
              opacity 180ms ease,
              visibility 180ms ease,
              transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
          }

          .mobile-product-info-sheet-open {
            opacity: 1;
            visibility: visible;
            transform: translateY(var(--product-info-sheet-drag-y, 0px));
          }

          .mobile-product-info-sheet__panel {
            width: min(100%, 460px);
            max-height: min(calc(100dvh - env(safe-area-inset-bottom, 0px) - 68px), 520px);
            display: flex;
            flex-direction: column;
            overflow: hidden;
            border: 1px solid rgba(197, 160, 89, 0.18);
            border-radius: 20px 20px 14px 14px;
            background: rgba(255, 255, 255, 0.98);
            box-shadow: 0 -18px 46px rgba(15, 23, 42, 0.22);
            pointer-events: auto;
          }

          .mobile-product-info-sheet__drag-zone {
            height: 20px;
            display: grid;
            place-items: center;
            flex: 0 0 auto;
            cursor: grab;
            touch-action: none;
          }

          .mobile-product-info-sheet__drag-zone:active {
            cursor: grabbing;
          }

          .mobile-product-info-sheet__handle {
            width: 38px;
            height: 3px;
            border-radius: 999px;
            background: rgba(100, 116, 139, 0.36);
          }

          .mobile-product-info-sheet__header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 0 14px 8px;
            border-bottom: 1px solid rgba(226, 232, 240, 0.92);
          }

          .mobile-product-info-sheet__title-group {
            min-width: 0;
            flex: 1;
          }

          .mobile-product-info-sheet__title {
            margin: 0;
            color: #1a2c4e;
            font-size: 15px;
            font-weight: 900;
            line-height: 1.2;
          }

          .mobile-product-info-sheet__close {
            width: 30px;
            height: 30px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            border: 1px solid rgba(226, 232, 240, 0.95);
            border-radius: 999px;
            background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
            color: #334155;
            box-shadow: 0 6px 14px rgba(15, 23, 42, 0.08);
          }

          .mobile-product-info-sheet__close :global(.material-symbols-outlined) {
            font-size: 17px !important;
          }

          .mobile-product-info-sheet__list {
            display: flex;
            flex-direction: column;
            gap: 5px;
            min-height: 0;
            overflow-y: visible;
            padding: 8px 10px 10px;
            scrollbar-width: none;
          }

          .mobile-product-info-sheet__item {
            box-sizing: border-box;
            width: 100%;
            min-height: 40px;
            display: grid;
            grid-template-columns: auto minmax(0, 1fr) auto;
            align-items: center;
            gap: 8px;
            padding: 7px 9px;
            border: 1px solid rgba(226, 232, 240, 0.96);
            border-radius: 12px;
            background: linear-gradient(180deg, #ffffff 0%, #fbfdff 100%);
            color: #1f2a44;
            font: inherit;
            text-align: left;
            text-decoration: none;
            cursor: pointer;
            box-shadow:
              0 8px 18px rgba(15, 23, 42, 0.06),
              inset 0 1px 0 rgba(255, 255, 255, 0.9);
            transition:
              border-color 180ms ease,
              background-color 180ms ease,
              transform 180ms ease,
              box-shadow 180ms ease;
          }

          .mobile-product-info-sheet__item:hover,
          .mobile-product-info-sheet__item:focus-visible {
            border-color: rgba(197, 160, 89, 0.3);
            background: linear-gradient(180deg, rgba(248, 243, 233, 0.94) 0%, rgba(255, 255, 255, 0.98) 100%);
            box-shadow:
              0 10px 20px rgba(15, 23, 42, 0.08),
              inset 0 0 0 1px rgba(197, 160, 89, 0.14);
            outline: none;
          }

          .mobile-product-info-sheet__item:active {
            transform: scale(0.985);
          }

          .mobile-product-info-sheet__icon {
            width: 27px;
            height: 27px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border-radius: 10px;
            background: rgba(197, 160, 89, 0.13);
            color: #8f6724;
            flex-shrink: 0;
          }

          .mobile-product-info-sheet__icon :global(.material-symbols-outlined) {
            font-size: 15px !important;
          }

          .mobile-product-info-sheet__label {
            min-width: 0;
            color: #1a2c4e;
            font-size: 12.8px;
            font-weight: 800;
            line-height: 1.18;
            overflow-wrap: anywhere;
          }

          .mobile-product-info-sheet__arrow {
            width: 23px;
            height: 23px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border-radius: 999px;
            background: rgba(26, 44, 78, 0.06);
            color: rgba(26, 44, 78, 0.58);
            flex-shrink: 0;
          }

          .mobile-product-info-sheet__arrow :global(.material-symbols-outlined) {
            font-size: 14px !important;
          }

          .mobile-bottom-order-toast {
            position: fixed;
            left: 50%;
            bottom: calc(env(safe-area-inset-bottom, 0px) + 92px);
            z-index: 997;
            width: min(calc(100vw - 24px), 320px);
            padding: 11px 14px;
            border: 1px solid rgba(239, 68, 68, 0.18);
            border-radius: 14px;
            background: rgba(15, 23, 42, 0.96);
            box-shadow: 0 18px 36px rgba(15, 23, 42, 0.2);
            color: #fff;
            font-size: 12px;
            font-weight: 700;
            line-height: 1.4;
            text-align: center;
            transform: translateX(-50%);
          }

          .mobile-bottom-nav {
            --mobile-bottom-item-height: 70px;
            --mobile-bottom-item-gap: 4px;
            --mobile-bottom-icon-size: 23px;
            --mobile-bottom-label-size: 13px;
            --mobile-bottom-label-line: 1.15;
            position: fixed;
            inset: auto 0 0;
            z-index: 995;
            display: block;
            padding: 0 9px calc(env(safe-area-inset-bottom, 0px) + 9px);
            pointer-events: none;
          }

          .mobile-bottom-nav__inner {
            max-width: var(--max-width);
            margin: 0 auto;
            display: grid;
            grid-template-columns: repeat(5, minmax(0, 1fr));
            align-items: stretch;
            gap: 4px;
            padding: 7px 6px;
            border: 1px solid rgba(197, 160, 89, 0.14);
            border-radius: 20px 20px 0 0;
            background: rgba(255, 255, 255, 0.97);
            backdrop-filter: blur(18px);
            box-shadow: 0 -12px 30px rgba(15, 23, 42, 0.12);
            pointer-events: auto;
          }

          .mobile-bottom-item {
            box-sizing: border-box;
            width: 100%;
            min-width: 0;
            display: flex;
            align-items: stretch;
            justify-content: stretch;
            min-height: var(--mobile-bottom-item-height);
            padding: 0;
            border: 0;
            background: transparent;
            color: #44546d;
            text-decoration: none;
            text-align: center;
            transition:
              background-color 180ms ease,
              color 180ms ease,
              border-color 180ms ease,
              transform 180ms ease,
              box-shadow 180ms ease;
          }

          .mobile-bottom-item-button {
            border: 0;
            background: transparent;
            font: inherit;
            appearance: none;
            cursor: pointer;
          }

          .mobile-bottom-item__content {
            box-sizing: border-box;
            width: 100%;
            min-width: 0;
            min-height: var(--mobile-bottom-item-height);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: var(--mobile-bottom-item-gap);
            padding: 7px 4px 6px;
            border: 1px solid transparent;
            border-radius: 15px;
            background: transparent;
            transition:
              background-color 180ms ease,
              border-color 180ms ease,
              box-shadow 180ms ease,
              color 180ms ease;
          }

          .mobile-bottom-item:hover .mobile-bottom-item__content,
          .mobile-bottom-item:focus-visible .mobile-bottom-item__content {
            color: #1a2c4e;
            border-color: rgba(197, 160, 89, 0.16);
            background: rgba(26, 44, 78, 0.05);
            outline: none;
          }

          .mobile-bottom-item-active .mobile-bottom-item__content {
            color: #1a2c4e;
            border-color: rgba(197, 160, 89, 0.22);
            background: linear-gradient(180deg, rgba(248, 243, 233, 0.9) 0%, rgba(255, 255, 255, 0.98) 100%);
            box-shadow: inset 0 0 0 1px rgba(197, 160, 89, 0.14);
          }

          .mobile-bottom-item-order .mobile-bottom-item__content {
            border-color: rgba(197, 160, 89, 0.28);
            background: linear-gradient(180deg, rgba(248, 243, 233, 0.94) 0%, rgba(255, 250, 240, 0.98) 100%);
            box-shadow:
              0 10px 22px rgba(197, 160, 89, 0.16),
              inset 0 0 0 1px rgba(197, 160, 89, 0.12);
          }

          .mobile-bottom-item-order .mobile-bottom-item__icon-wrap {
            background: linear-gradient(135deg, #d8b06f 0%, #b9883c 100%);
            color: #fff;
            box-shadow: 0 8px 16px rgba(185, 136, 60, 0.24);
          }

          .mobile-bottom-item-order .mobile-bottom-item__icon {
            color: currentColor;
          }

          .mobile-bottom-item-order .mobile-bottom-item__label {
            color: #8f6724;
            font-weight: 800;
          }

          .mobile-bottom-item-order:hover .mobile-bottom-item__content,
          .mobile-bottom-item-order:focus-visible .mobile-bottom-item__content,
          .mobile-bottom-item-order.mobile-bottom-item-active .mobile-bottom-item__content {
            border-color: rgba(185, 136, 60, 0.34);
            background: linear-gradient(180deg, rgba(255, 247, 230, 0.98) 0%, rgba(255, 252, 246, 1) 100%);
            box-shadow:
              0 14px 28px rgba(185, 136, 60, 0.18),
              inset 0 0 0 1px rgba(185, 136, 60, 0.14);
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__content {
            min-height: var(--mobile-bottom-item-height);
            padding: 7px 4px 6px;
            border-color: rgba(166, 75, 42, 0.22);
            background: linear-gradient(180deg, rgba(255, 248, 244, 0.98) 0%, rgba(255, 255, 255, 1) 100%);
            box-shadow: inset 0 0 0 1px rgba(166, 75, 42, 0.08);
          }

          .mobile-bottom-item-order-confirm .mobile-bottom-item__content {
            min-height: calc(var(--mobile-bottom-item-height) + 2px);
            padding: 6px 5px 7px;
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__icon-wrap {
            background: linear-gradient(135deg, rgba(245, 217, 204, 0.98) 0%, rgba(232, 180, 154, 0.98) 100%);
            color: rgb(166, 75, 42);
            box-shadow: 0 6px 12px rgba(166, 75, 42, 0.14);
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__label {
            color: rgb(166, 75, 42);
            font-weight: 800;
          }

          .mobile-bottom-item-order-entry:hover .mobile-bottom-item__content,
          .mobile-bottom-item-order-entry:focus-visible .mobile-bottom-item__content,
          .mobile-bottom-item-order-entry.mobile-bottom-item-active .mobile-bottom-item__content {
            border-color: rgba(166, 75, 42, 0.28);
            background: linear-gradient(180deg, rgba(255, 244, 238, 0.98) 0%, rgba(255, 255, 255, 1) 100%);
            box-shadow: inset 0 0 0 1px rgba(166, 75, 42, 0.1);
          }

          .mobile-bottom-item-order-confirm .mobile-bottom-item__content {
            color: #fffaf0;
            border-color: rgba(21, 41, 76, 0.44);
            background: linear-gradient(180deg, #2a487f 0%, #1a2c4e 100%);
            box-shadow:
              0 14px 28px rgba(26, 44, 78, 0.24),
              inset 0 0 0 1px rgba(255, 255, 255, 0.08);
          }

          .mobile-bottom-item-order-confirm .mobile-bottom-item__icon-wrap {
            background: linear-gradient(135deg, #f7d48d 0%, #d3a24f 100%);
            color: #1a2c4e;
            box-shadow: 0 8px 18px rgba(211, 162, 79, 0.28);
          }

          .mobile-bottom-item-order-confirm .mobile-bottom-item__label {
            color: #fffaf0;
          }

          .mobile-bottom-item-order-confirm:hover .mobile-bottom-item__content,
          .mobile-bottom-item-order-confirm:focus-visible .mobile-bottom-item__content,
          .mobile-bottom-item-order-confirm.mobile-bottom-item-active .mobile-bottom-item__content {
            border-color: rgba(26, 44, 78, 0.52);
            background: linear-gradient(180deg, #31518e 0%, #1d3258 100%);
            box-shadow:
              0 16px 30px rgba(26, 44, 78, 0.28),
              inset 0 0 0 1px rgba(255, 255, 255, 0.1);
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__label-wrap,
          .mobile-bottom-item-order-confirm .mobile-bottom-item__label-wrap {
            min-height: auto;
            flex-basis: auto;
          }

          .mobile-bottom-item__label-wrap-multiline {
            align-items: center;
          }

          .mobile-bottom-item__label-multiline {
            flex-direction: column;
            gap: 0;
            font-size: inherit;
            line-height: var(--mobile-bottom-label-line);
          }

          .mobile-bottom-item__icon-wrap {
            box-sizing: border-box;
            position: relative;
            width: var(--mobile-bottom-icon-size);
            min-width: var(--mobile-bottom-icon-size);
            height: var(--mobile-bottom-icon-size);
            flex: 0 0 var(--mobile-bottom-icon-size);
            display: flex;
            align-items: center;
            justify-content: center;
            margin: 0;
            border-radius: 999px;
            background: rgba(26, 44, 78, 0.06);
            transition: background-color 180ms ease, color 180ms ease;
          }

          .mobile-bottom-item__badge {
            position: absolute;
            top: -5px;
            right: -7px;
            min-width: 16px;
            height: 16px;
            padding: 0 4px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border-radius: 999px;
            background: #dc2626;
            color: #fff;
            font-size: 9px;
            font-weight: 800;
            line-height: 1;
            box-shadow: 0 6px 14px rgba(220, 38, 38, 0.28);
          }

          .mobile-bottom-item__badge-wide {
            min-width: 20px;
          }

          .mobile-bottom-item__icon {
            display: block;
            font-size: 15px !important;
            line-height: 1;
          }

          .mobile-bottom-item__icon-wrap-active {
            background: rgba(197, 160, 89, 0.18);
            color: var(--accent);
          }

          .mobile-bottom-item__icon-active {
            color: var(--accent);
            font-variation-settings: "FILL" 1, "wght" 500, "GRAD" 0, "opsz" 24;
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__icon-wrap.mobile-bottom-item__icon-wrap-active {
            background: linear-gradient(135deg, rgba(245, 217, 204, 0.98) 0%, rgba(232, 180, 154, 0.98) 100%);
            color: rgb(166, 75, 42);
          }

          .mobile-bottom-item-order-confirm .mobile-bottom-item__icon-wrap.mobile-bottom-item__icon-wrap-active {
            background: linear-gradient(135deg, #f7d48d 0%, #d3a24f 100%);
            color: #1a2c4e;
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__icon.mobile-bottom-item__icon-active {
            color: rgb(166, 75, 42);
          }

          .mobile-bottom-item-order-confirm .mobile-bottom-item__icon.mobile-bottom-item__icon-active {
            color: #1a2c4e;
          }

          .mobile-bottom-item__label-wrap {
            box-sizing: border-box;
            display: flex;
            align-items: center;
            justify-content: center;
            width: 100%;
            min-width: 0;
            max-width: 100%;
            min-height: auto;
            flex: 0 1 auto;
            transition: min-height 180ms ease;
          }

          .mobile-bottom-item__label {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 0;
            max-width: 100%;
            width: 100%;
            font-size: var(--mobile-bottom-label-size);
            font-weight: 700;
            line-height: var(--mobile-bottom-label-line);
            text-align: center;
            white-space: normal;
            overflow: visible;
            text-overflow: clip;
            letter-spacing: -0.02em;
            word-break: normal;
            overflow-wrap: anywhere;
            margin: 0;
            padding: 0;
          }

          .mobile-bottom-item__label-line {
            display: block;
            width: 100%;
            min-width: 0;
            max-width: 100%;
            line-height: inherit;
          }

          .mobile-bottom-item-active:not(.mobile-bottom-item-order-confirm) .mobile-bottom-item__label {
            color: #44546d;
          }

          .mobile-bottom-item-products .mobile-bottom-item__label,
          .mobile-bottom-item-products.mobile-bottom-item-active .mobile-bottom-item__label,
          .mobile-bottom-item-products:hover .mobile-bottom-item__label,
          .mobile-bottom-item-products:focus-visible .mobile-bottom-item__label {
            color: rgb(26, 26, 26);
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__label,
          .mobile-bottom-item-order-entry.mobile-bottom-item-active .mobile-bottom-item__label,
          .mobile-bottom-item-order-entry:hover .mobile-bottom-item__label,
          .mobile-bottom-item-order-entry:focus-visible .mobile-bottom-item__label {
            color: rgb(166, 75, 42);
          }

          :global(body) {
            padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 100px);
          }
        }

        @media (max-width: 420px) {
          .mobile-products-sheet {
            left: 8px;
            width: max-content;
            min-width: min(320px, calc(100vw - 16px));
            max-width: calc(100vw - 16px);
            bottom: calc(env(safe-area-inset-bottom, 0px) + 82px);
            padding: 12px;
          }

          .mobile-product-info-sheet {
            padding-left: 8px;
            padding-right: 8px;
            padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 5px);
          }

          .mobile-product-info-sheet__panel {
            max-height: min(calc(100dvh - env(safe-area-inset-bottom, 0px) - 62px), 500px);
            border-radius: 18px 18px 13px 13px;
          }

          .mobile-product-info-sheet__header {
            padding-left: 12px;
            padding-right: 12px;
          }

          .mobile-product-info-sheet__list {
            gap: 4px;
            padding: 7px 9px 9px;
          }

          .mobile-product-info-sheet__item {
            min-height: 38px;
            padding: 6px 8px;
            border-radius: 11px;
            gap: 7px;
          }

          .mobile-bottom-order-toast {
            width: min(calc(100vw - 16px), 300px);
            bottom: calc(env(safe-area-inset-bottom, 0px) + 84px);
            padding: 10px 12px;
            font-size: 11.5px;
          }

          .mobile-products-sheet__title {
            font-size: 14px;
          }

          .mobile-products-link {
            min-height: 46px;
            padding: 10px 11px;
            border-radius: 13px;
            column-gap: 10px;
          }

          .mobile-products-children {
            margin-left: 10px;
            padding-left: 8px;
          }

          .mobile-products-link-child {
            min-height: 42px;
            padding-top: 8px;
            padding-bottom: 8px;
          }

          .mobile-products-link__name {
            font-size: 14px;
            line-height: 1.28;
          }

          .mobile-products-link__meta {
            gap: 7px;
          }

          .mobile-products-link__arrow {
            width: 22px;
            height: 22px;
            font-size: 15px !important;
          }

          .mobile-products-link__meta-parent {
            flex-basis: 22px;
            width: 22px;
            min-width: 22px;
            height: 22px;
          }

          .mobile-bottom-nav {
            --mobile-bottom-item-height: 68px;
            --mobile-bottom-icon-size: 22px;
            --mobile-bottom-label-size: 13px;
            padding: 0 7px calc(env(safe-area-inset-bottom, 0px) + 7px);
          }

          .mobile-bottom-nav__inner {
            gap: 4px;
            padding: 7px 6px;
          }

          .mobile-bottom-item,
          .mobile-bottom-item__content {
            min-height: var(--mobile-bottom-item-height);
          }

          .mobile-bottom-item__content {
            padding: 6px 3px 5px;
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__content {
            min-height: var(--mobile-bottom-item-height);
            padding: 6px 3px 5px;
          }

          .mobile-bottom-item-order-confirm .mobile-bottom-item__content {
            min-height: calc(var(--mobile-bottom-item-height) + 2px);
            padding: 6px 4px 6px;
          }

          .mobile-bottom-item__icon-wrap {
            width: var(--mobile-bottom-icon-size);
            height: var(--mobile-bottom-icon-size);
            min-width: var(--mobile-bottom-icon-size);
            flex-basis: var(--mobile-bottom-icon-size);
          }

          .mobile-bottom-item__icon {
            font-size: 14px !important;
          }

          .mobile-bottom-item__label-wrap {
            min-height: auto;
            flex-basis: auto;
          }

          .mobile-bottom-item__label {
            font-size: var(--mobile-bottom-label-size);
          }

          .mobile-bottom-item-order-entry .mobile-bottom-item__label-wrap,
          .mobile-bottom-item-order-confirm .mobile-bottom-item__label-wrap {
            min-height: auto;
            flex-basis: auto;
          }
        }

        @media (min-width: 375px) and (max-width: 767px) {
          .mobile-bottom-nav__inner {
            grid-template-columns: repeat(5, minmax(0, 1fr));
          }
        }
      `}</style>
    </>
  );
}
