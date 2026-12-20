import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useReducedMotion } from "framer-motion";
import { album, questions } from "@/data/album";
import { nextChapter } from "@/data/chapters";
import { asset } from "@/lib/asset";
import BackButton from "@/components/BackButton";
import VinylSwitcher from "@/components/VinylSwitcher";
import "./questions-typewriter.css";

/**
 * 年度十二问 · 打字机（可编辑版）
 *
 * 四层结构：
 *   1. 底图（红帘 + 聚光灯 + 红色打字机）；
 *   2. 从打字机滚筒里“吐出来”的一张米白信纸；
 *   3. 纸上的字：Q / A + 闪烁光标；
 *   4. 纸角一支小笔：点它才进入编辑；编辑态底部出现「保存 / 还原 / 取消」。
 *
 * 交互契约：
 *   - 单击任意处：往下走一拍（问完 → 揭回答 → 下一问），回答不再自己冒出来。
 *   - 空格键：同单击；编辑态就是普通的空格。
 *   - 纸角的小笔 / 双击纸面：进入编辑。
 *   - 读完后单击回封面，向下滑则进入年度群像；阅读中途不响应滚轮 / 滑动翻页。
 *   - 编辑内容按 question.id 存 localStorage，下次进来仍是用户写的版本。
 *   - 保存后立刻把用户写的字摊开，不再逐字重打（那是给“原文”的仪式）。
 *
 * 从唱片页下滑进来固定从第一问开始；直接带 ?n=1…12 访问时仍可从对应那一问开始。
 * 选中的唱片会作为背景音乐一直放下去，页面本身不再自动跳转。
 */

/** 滚筒在底图中的纵向位置（0 = 图片顶边，1 = 图片底边）。 */
const ROLLER_RATIO = 0.505;
/* 独白的下一章是年度群像，章节顺序统一由 chapters.ts 决定。 */
const NEXT_CHAPTER_PATH = nextChapter("questions")?.path ?? "/gallery/group";

/** 纸顶到屏幕顶的留白：太贴边会像一张悬在空中的卡片。 */
const TOP_MARGIN = 116;

/** 开场：先黑屏 0.5s，再花 1.5s 把纸吐出来（与 CSS 的 height 过渡时长一致）。 */
const FEED_DELAY = 500;
const FEED_DURATION = 1500;

/** 逐字的随机延迟区间（毫秒）。 */
const TYPE_MIN = 30;
const TYPE_MAX = 90;

const STORAGE_KEY = "tw-pages:v1";

/**
 * 旧版模板曾把「填写提示」当成第十二问等题目的默认回答，旧页面又会把它存进
 * localStorage 的 tw-pages:v1。新版换成彩蛋回信后，这条历史副本仍会冒充
 * “用户改过的内容”把原文盖住（第 12 问最常见）。这里只清理旧版模板提示语，
 * 用户自己写过的回答一律保留。
 */
const LEGACY_TEMPLATE_HINT = "这是模板自带的回答提示，正式填写时请把它换成你自己的话。";

type PageCopy = { q: string; a: string; at?: string };
type CopyStore = Record<string, PageCopy>;

const randomDelay = () => TYPE_MIN + Math.random() * (TYPE_MAX - TYPE_MIN);

type Phase = "intro" | "typing" | "asked" | "waiting" | "clearing" | "done";

/** 读取用户改过的页面。坏数据 / 隐私模式都会安静地退回到原文。 */
function loadCopies(): CopyStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: CopyStore = {};
    let droppedLegacyHint = false;
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const record = value as Partial<PageCopy>;
      const q = typeof record.q === "string" ? record.q : "";
      const a = typeof record.a === "string" ? record.a : "";
      const at = typeof record.at === "string" && !Number.isNaN(Date.parse(record.at))
        ? record.at
        : undefined;
      if (a.trimStart().startsWith(LEGACY_TEMPLATE_HINT)) {
        droppedLegacyHint = true;
        continue;
      }
      if (q.trim() || a.trim()) out[id] = { q, a, at };
    }
    // 清掉这条历史提示后写回，避免它以后再次盖住彩蛋回信。
    if (droppedLegacyHint) persistCopies(out);
    return out;
  } catch {
    return {};
  }
}

function persistCopies(store: CopyStore) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* 无痕模式 / 配额满：不阻断阅读，只是这次改动不落盘 */
  }
}

export default function QuestionsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const reduceMotion = useReducedMotion() ?? false;
  const reduceRef = useRef(reduceMotion);
  reduceRef.current = reduceMotion;

  /**
   * 唱片页下滑过来时带 ?n=1…12：直接从这一问开始。
   * 没带、不是整数、越界，都退回第一问。
   */
  const requested = Number(searchParams.get("n"));
  const startRound =
    Number.isInteger(requested) && requested >= 1 && requested <= questions.length
      ? requested - 1
      : 0;
  const startRoundRef = useRef(startRound);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const qRef = useRef<HTMLTextAreaElement>(null);
  const aRef = useRef<HTMLTextAreaElement>(null);

  const [phase, setPhase] = useState<Phase>("intro");
  const [round, setRound] = useState(0);
  const [qText, setQText] = useState("");
  const [aText, setAText] = useState("");
  const [fed, setFed] = useState(false);
  const [copies, setCopies] = useState<CopyStore>(loadCopies);
  const copiesRef = useRef(copies);
  copiesRef.current = copies;

  const [editing, setEditing] = useState(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  const [draftQ, setDraftQ] = useState("");
  const [draftA, setDraftA] = useState("");

  /** 当前逐字打的是问题（q）还是回答（a）；中途点击补全时要靠它决定下一步。 */
  const typingTargetRef = useRef<"q" | "a" | null>(null);

  /**
   * 每一次“重新开始一段打字”都会把 token 加一。
   * 所有 await 醒来后都要核对 token：对不上就说明这段打字已被跳过 / 翻页 / 卸载，
   * 直接 return，避免旧定时器把新一段的文字写坏。
   */
  const tokenRef = useRef(0);

  /** 翻页的 380ms 空档里锁住输入，防止连点把 round 加两次。 */
  const transitionRef = useRef(false);
  const clearTimerRef = useRef<number | null>(null);
  /** 一次阅读结束后的离页动作只执行一次，避免点击与滑动撞在一起。 */
  const leavingRef = useRef(false);

  const advanceRef = useRef<() => void>(() => {});

  const leaveFor = useCallback(
    (path: string) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      navigate(path);
    },
    [navigate],
  );

  /** 某一页最终要显示的文字：用户改过的优先，否则用原文。 */
  const copyFor = useCallback((index: number): PageCopy => {
    const current = questions[index];
    const stored = copiesRef.current[current.id];
    if (!stored) return { q: current.question, a: current.content };
    // 编辑台保存后 questions.json 会带上更新时间。它比本地副本新时，以网页为准，
    // 不然手机上填写的回答会被这个浏览器里旧的本机副本盖住。
    const serverAt = current.updatedAt ? Date.parse(current.updatedAt) : NaN;
    const localAt = stored.at ? Date.parse(stored.at) : NaN;
    if (!Number.isNaN(serverAt) && (Number.isNaN(localAt) || serverAt > localAt)) {
      return { q: current.question, a: current.content };
    }
    return {
      q: stored.q.trim() ? stored.q : current.question,
      a: stored.a,
    };
  }, []);

  /** 可被打断的 sleep：醒来后由调用方检查 token。 */
  const sleep = useCallback(
    (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      }),
    [],
  );

  /**
   * 逐字打一段文字。
   * apply 用函数式 setState，避免 React 批处理时丢掉中间字符。
   * 返回 false 表示这段打字被打断，调用方应立刻收手。
   */
  const typeChars = useCallback(
    async (token: number, text: string, apply: (char: string) => void) => {
      const chars = Array.from(text);
      for (let i = 0; i < chars.length; i += 1) {
        if (tokenRef.current !== token) return false;
        apply(chars[i]);
        await sleep(randomDelay());
      }
      return tokenRef.current === token;
    },
    [sleep],
  );

  /**
   * 打一问：问题逐字打完就停在 asked，回答等用户单击后再由 typeAnswer 打。
   * 这样“什么时候揭晓”完全交给读者，而不是定时器一响就自动冒出来。
   */
  const runRound = useCallback(
    async (index: number) => {
      const token = ++tokenRef.current;
      transitionRef.current = false;
      typingTargetRef.current = null;

      const copy = copyFor(index);

      setRound(index);
      setQText("");
      setAText("");
      setPhase("typing");
      if (textRef.current) textRef.current.scrollTop = 0;

      // 尊重“减少动态效果”：不做逐字动画，直接把问题摊开；回答仍等单击。
      if (reduceRef.current) {
        setQText(`Q: ${copy.q}`);
        setPhase("asked");
        return;
      }

      setQText("Q: ");
      await sleep(240);
      if (tokenRef.current !== token) return;

      typingTargetRef.current = "q";
      const questionDone = await typeChars(token, copy.q, (char) =>
        setQText((prev) => prev + char),
      );
      if (!questionDone) return;

      typingTargetRef.current = null;
      setPhase("asked");
    },
    [copyFor, sleep, typeChars],
  );

  /**
   * 单击揭晓回答：从空行开始把 A 逐字打出来。
   * 回答为空（用户把原文删光了）就直接翻开，不假装有字可打。
   */
  const typeAnswer = useCallback(async () => {
    if (typingTargetRef.current) return;

    const copy = copyFor(round);
    const token = ++tokenRef.current;
    const endPhase: Phase = round === questions.length - 1 ? "done" : "waiting";

    if (!copy.a.trim()) {
      setPhase(endPhase);
      return;
    }

    if (reduceRef.current) {
      setAText(`A: ${copy.a}`);
      setPhase(endPhase);
      return;
    }

    typingTargetRef.current = "a";
    setPhase("typing");
    setAText("A: ");
    await sleep(180);
    if (tokenRef.current !== token) {
      if (typingTargetRef.current === "a") typingTargetRef.current = null;
      return;
    }

    const answerDone = await typeChars(token, copy.a, (char) =>
      setAText((prev) => prev + char),
    );
    if (!answerDone) return;

    typingTargetRef.current = null;
    setPhase(endPhase);
  }, [copyFor, round, sleep, typeChars]);

  /**
   * 打字途中按空格 / 点击：把当前这一段一次性补全。
   * 补的是问题就停在 asked（等着揭回答），补的是回答才进入 waiting / done。
   * 先加 token，再补文字，旧的那条 async 循环醒来后就会自己退出。
   */
  const finishTyping = useCallback(() => {
    tokenRef.current += 1;
    const target = typingTargetRef.current;
    typingTargetRef.current = null;

    const copy = copyFor(round);
    setQText(`Q: ${copy.q}`);

    // target 为空只出现在“Q: 已落、还在 240ms 换行里”这一小段，也算问题段。
    if (target !== "a") {
      setAText("");
      setPhase("asked");
      return;
    }

    setAText(copy.a.trim() ? `A: ${copy.a}` : "");
    setPhase(round === questions.length - 1 ? "done" : "waiting");
  }, [copyFor, round]);

  /** 进入编辑：先补全这一页，再把当前文字装进草稿。 */
  const beginEdit = useCallback(() => {
    if (editingRef.current) return;
    if (phase === "intro" || phase === "clearing") return;

    if (phase === "typing") finishTyping();

    const copy = copyFor(round);
    setDraftQ(copy.q);
    setDraftA(copy.a);
    setEditing(true);
    if (textRef.current) textRef.current.scrollTop = 0;
  }, [copyFor, finishTyping, phase, round]);

  /** 保存：写入 localStorage，并立刻把改好的字摊在纸上。 */
  const saveEdit = useCallback(() => {
    const current = questions[round];
    const q = draftQ.trim() ? draftQ.trim() : current.question;
    const a = draftA.trim();

    const next: CopyStore = {
      ...copiesRef.current,
      [current.id]: { q, a, at: new Date().toISOString() },
    };
    copiesRef.current = next;
    setCopies(next);
    persistCopies(next);

    tokenRef.current += 1;
    transitionRef.current = false;
    setQText(`Q: ${q}`);
    setAText(a ? `A: ${a}` : "");
    setPhase(round === questions.length - 1 ? "done" : "waiting");
    setEditing(false);
    if (textRef.current) textRef.current.scrollTop = 0;
  }, [draftA, draftQ, round]);

  /** 取消：丢掉这次草稿，纸面保持刚才补全的原文。 */
  const cancelEdit = useCallback(() => {
    setEditing(false);
    if (textRef.current) textRef.current.scrollTop = 0;
  }, []);

  /** 编辑态快捷键：Esc 取消，Ctrl/Cmd + Enter 保存（和纸角的「完成」同一个出口）。 */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!editingRef.current) return;

      if (event.key === "Escape") {
        event.preventDefault();
        cancelEdit();
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        saveEdit();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cancelEdit, saveEdit]);

  /** 还原原文：删掉这一页的本地覆盖，再重新打一遍。 */
  const resetCopy = useCallback(() => {
    const current = questions[round];
    const next: CopyStore = { ...copiesRef.current };
    delete next[current.id];
    copiesRef.current = next;
    setCopies(next);
    persistCopies(next);

    setEditing(false);
    void runRound(round);
  }, [round, runRound]);

  /**
   * 空格键 / 点击的唯一入口：
   *   typing   → 补全当前这一段（问题 → asked；回答 → waiting）
   *   asked    → 揭晓回答
   *   waiting  → 清空纸面，停 380ms，打下一组
   *   done     → 回到封面页
   * 编辑态不翻页。
   */
  const advance = useCallback(() => {
    if (editingRef.current || transitionRef.current) return;

    if (phase === "typing") {
      finishTyping();
      return;
    }

    if (phase === "asked") {
      void typeAnswer();
      return;
    }

    const scheduleNext = (nextRound: number) => {
      if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = window.setTimeout(() => {
        transitionRef.current = false;
        void runRound(nextRound);
      }, 380);
    };

    if (phase === "waiting" && round < questions.length - 1) {
      transitionRef.current = true;
      tokenRef.current += 1;
      setPhase("clearing");
      setQText("");
      setAText("");
      scheduleNext(round + 1);
      return;
    }

    if (phase === "done") {
      leaveFor("/");
    }
  }, [phase, round, finishTyping, runRound, typeAnswer, leaveFor]);

  advanceRef.current = advance;

  /* ---------- 开场：延迟 0.5s → 吐纸 1.5s → 开始打字 ---------- */
  useEffect(() => {
    const token = ++tokenRef.current;

    const feedTimer = window.setTimeout(() => {
      if (tokenRef.current !== token) return;
      setFed(true);

      const typeTimer = window.setTimeout(() => {
        if (tokenRef.current !== token) return;
        void runRound(startRoundRef.current);
      }, reduceRef.current ? 0 : FEED_DURATION);

      // typeTimer 不需要单独清理：卸载时 token 会失效，回调里会自己 return。
      void typeTimer;
    }, reduceRef.current ? 0 : FEED_DELAY);

    return () => {
      tokenRef.current += 1;
      window.clearTimeout(feedTimer);
    };
  }, [runRound]);

  /* ---------- 页面级：标题、锁滚动、黑底 ---------- */
  useEffect(() => {
    const title = document.title;
    document.title = `年度十二问 · ${album.meta.year}`;

    const { body } = document;
    const previousOverflow = body.style.overflow;
    const previousBg = body.style.backgroundColor;
    body.style.overflow = "hidden";
    body.style.backgroundColor = "#000";

    return () => {
      document.title = title;
      body.style.overflow = previousOverflow;
      body.style.backgroundColor = previousBg;
    };
  }, []);

  /* ---------- 空格键：编辑时不翻页 ---------- */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" && event.key !== " ") return;
      if (event.repeat || editingRef.current) return;

      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName))
        return;

      event.preventDefault();
      advanceRef.current();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /* ---------- 读完之后：向下滑进入年度群像 ---------- */
  useEffect(() => {
    if (phase !== "done" || editing) return;

    let acc = 0;
    let lastAt = 0;
    let lockUntil = 0;

    const onWheel = (event: WheelEvent) => {
      if (leavingRef.current) return;
      if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;

      const now = performance.now();
      if (now < lockUntil) return;
      if (now - lastAt > 320) acc = 0;
      lastAt = now;
      acc += event.deltaY;
      if (acc < 60) return;

      acc = 0;
      lockUntil = now + 420;
      leaveFor(NEXT_CHAPTER_PATH);
    };

    let startY = 0;
    const onTouchStart = (event: TouchEvent) => {
      startY = event.touches[0]?.clientY ?? 0;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (leavingRef.current) return;
      const endY = event.changedTouches[0]?.clientY ?? startY;
      if (startY - endY >= 46) leaveFor(NEXT_CHAPTER_PATH);
    };

    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [editing, leaveFor, phase]);

  /* ---------- 编辑态：Ctrl/⌘+Enter 保存，Esc 取消 ---------- */
  useEffect(() => {
    if (!editing) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        saveEdit();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        cancelEdit();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cancelEdit, editing, saveEdit]);

  useEffect(
    () => () => {
      if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
    },
    [],
  );

  /* ---------- 打字时让纸上的内容始终跟着光标走 ---------- */
  useEffect(() => {
    const el = textRef.current;
    if (!el || editingRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [qText, aText]);

  /* ---------- 编辑：问题框最多长到四行，回答框在纸内自己滚 ---------- */
  useLayoutEffect(() => {
    if (!editing) return;
    const el = qRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [editing, draftQ]);

  useEffect(() => {
    if (!editing) return;
    const timer = window.setTimeout(() => {
      const el = aRef.current;
      if (!el) return;
      // 不让 focus 把整张纸滚走：问题要留在纸顶，回答框自己滚到末尾。
      el.focus({ preventScroll: true });
      const end = el.value.length;
      el.setSelectionRange(end, end);
      el.scrollTop = el.scrollHeight;
    }, 60);
    return () => window.clearTimeout(timer);
  }, [editing]);

  /* ---------- 对位：把底图的“滚筒线”换算成 CSS 变量 ---------- */
  useLayoutEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!root || !stage) return;

    const applyGeometry = () => {
      const rect = stage.getBoundingClientRect();
      const rollerInStage = rect.height * ROLLER_RATIO;
      // 滚筒在“屏幕坐标系”里的位置。超宽屏（21:9）时底图会比视口高，
      // 顶边被裁掉，所以纸张高度必须按屏幕坐标算，否则纸顶会被推出视口。
      const rollerOnScreen = rect.top + rollerInStage;

      // 比初版矮一截：底边插进压纸杆下的暗槽，顶部留出呼吸的留白。
      const paperHeight = Math.max(
        170,
        Math.min(380, rollerOnScreen - TOP_MARGIN),
      );
      const paperWidth = Math.max(
        210,
        Math.min(
          rect.width * 0.2125,
          360,
          paperHeight * 0.97,
          window.innerWidth * 0.86,
        ),
      );

      root.style.setProperty("--tw-roller-y", `${rollerInStage}px`);
      root.style.setProperty("--tw-paper-h", `${paperHeight}px`);
      root.style.setProperty("--tw-paper-w", `${paperWidth}px`);
    };

    applyGeometry();
    const observer = new ResizeObserver(applyGeometry);
    observer.observe(stage);
    window.addEventListener("resize", applyGeometry);
    window.addEventListener("orientationchange", applyGeometry);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", applyGeometry);
      window.removeEventListener("orientationchange", applyGeometry);
    };
  }, []);

  const showCaret =
    !editing && (phase === "typing" || phase === "asked" || phase === "waiting");

  /**
   * 纸面上的字溢出后，内容会跟着光标往上滚。
   * 这时候把顶部的渐隐加深，被卷走的那一行就是“淡出纸面”，
   * 而不是被硬生生切掉半截。
   */
  const syncTextFade = (node: HTMLDivElement) => {
    const scrolled = node.scrollTop > 8;
    if (node.dataset.scrolled !== String(scrolled)) {
      node.dataset.scrolled = String(scrolled);
    }
  };

  const liveMessage = editing
    ? "正在修改这一页。"
    : phase === "typing"
      ? `正在打第 ${round + 1} 问。`
      : phase === "asked"
        ? `第 ${round + 1} 问已问完。`
        : phase === "waiting"
          ? `第 ${round + 1} 问已回答。`
          : phase === "done"
            ? "十二问已全部读毕。"
            : "";

  return (
    <main
      ref={rootRef}
      className="tw-page"
      onClick={(event) => {
        const target = event.target as HTMLElement;
        // 按钮、链接、输入框自己处理。
        if (target.closest("[data-tw-ui]")) return;
        if (editingRef.current) return;
        if (phase === "clearing") return;
        advanceRef.current();
      }}
      onDoubleClick={(event) => {
        // 双击纸面也能进编辑；单击不会，避免和“揭晓回答”抢手势。
        if ((event.target as HTMLElement).closest(".tw-paper")) beginEdit();
      }}
    >
      <link rel="preload" as="image" href={asset("/images/typewriter-bg.jpg")} />

      <h1 className="tw-sr-only">{album.meta.title} · 十二问</h1>

      <BackButton />
      {fed && !editing ? <VinylSwitcher /> : null}

      {/* 背景：固定 16:9 的 cover 画布，居中靠下，等比裁切 */}
      <div ref={stageRef} className="tw-stage">
        <img
          className="tw-bg"
          src={asset("/images/typewriter-bg.jpg")}
          alt=""
          draggable={false}
          decoding="async"
        />
        <div aria-hidden className="tw-vignette" />

        <div className={fed ? "tw-paper-layer is-fed" : "tw-paper-layer"}>
          {/*
            纸张容器：高度从 0 过渡到 --tw-paper-h。
            top = 滚筒线，translateY(-100%) 把「底边」钉在滚筒上；
            高度长出来的部分只会向上长，所以纸看起来是被滚筒吐出来的。
          */}
          <div className="tw-paper-port">
            <div className={editing ? "tw-paper is-editing" : "tw-paper"}>
              {!editing && (
                <button
                  type="button"
                  className="tw-pencil"
                  data-tw-ui
                  aria-label="修改这一页"
                  onClick={beginEdit}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 20h4L20 8a2.8 2.8 0 0 0-4-4L4 16v4z" />
                    <path d="M13.5 6.5 17.5 10.5" />
                  </svg>
                </button>
              )}
              {editing && (
                <button
                  type="button"
                  className="tw-done"
                  data-tw-ui
                  aria-label="保存并完成编辑"
                  onClick={saveEdit}
                >
                  完成
                </button>
              )}
              <div
                ref={textRef}
                className="tw-text"
                data-editing={editing}
                onScroll={(event) => syncTextFade(event.currentTarget)}
              >
                {editing ? (
                  <div className="tw-editor">
                    <label className="tw-sr-only" htmlFor="tw-edit-q">
                      编辑问题
                    </label>
                    <textarea
                      id="tw-edit-q"
                      ref={qRef}
                      className="tw-edit-q"
                      value={draftQ}
                      onChange={(event) => setDraftQ(event.target.value)}
                      placeholder="写下你的问题…"
                      spellCheck={false}
                      rows={2}
                    />

                    <label className="tw-sr-only" htmlFor="tw-edit-a">
                      编辑回答
                    </label>
                    <textarea
                      id="tw-edit-a"
                      ref={aRef}
                      className="tw-edit-a"
                      value={draftA}
                      onChange={(event) => setDraftA(event.target.value)}
                      placeholder="在这里补充你的回答…"
                      spellCheck={false}
                      rows={4}
                    />
                  </div>
                ) : (
                  <>
                    {qText && (
                      <p className="tw-q">
                        {qText}
                        {showCaret && !aText && (
                          <span aria-hidden className="tw-caret" />
                        )}
                      </p>
                    )}
                    {aText && (
                      <p className="tw-a">
                        {aText}
                        {showCaret && <span aria-hidden className="tw-caret" />}
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 机器前景：压纸杆和机头压在纸上，纸才是「插进机器」而不是浮在上面 */}
        <img
          className="tw-machine-front"
          src={asset("/images/typewriter-bg.jpg")}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
      </div>

      <div aria-hidden className="tw-grain" />

      {editing && (
        <footer className="tw-hud is-editing">
          <div className="tw-edit-actions" data-tw-ui>
            <button
              className="tw-edit-btn is-primary"
              type="button"
              onClick={saveEdit}
            >
              保存并退出
            </button>
            <button className="tw-edit-btn" type="button" onClick={resetCopy}>
              还原原文
            </button>
            <button className="tw-edit-btn" type="button" onClick={cancelEdit}>
              取消
            </button>
          </div>
        </footer>
      )}

      {phase === "done" && !editing ? (
        <p className="tw-end-hint" aria-hidden="true">
          单击回到封面 · 下滑进入拾光
        </p>
      ) : null}

      <p aria-live="polite" className="tw-sr-only">
        {liveMessage}
      </p>
    </main>
  );
}
