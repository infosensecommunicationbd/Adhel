"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

/* The shop assistant a shopper meets on the homepage.

   Three things it will not do. It will not chat before it knows who it is
   talking to, so the shop can follow up and a handover to WhatsApp arrives
   already introduced. It will not render a product from the model's sentence —
   the cards come from the shortlist the server picked out of the live catalog.
   And it will not pretend to be available: when the assistant host is not
   configured or cannot be reached, the shopper gets the shop's email and
   WhatsApp number instead of an apology that leads nowhere. */

import Link from "next/link";
import {
  Mail,
  MessageCircle,
  Phone,
  Send,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  QUICK_QUESTIONS,
  STORE_CONTACT,
  handoffMessage,
  normalizePhone,
  type AssistantProduct,
} from "../lib/chat/store-knowledge";
import { formatBdt } from "../lib/commerce-totals";
import { formatQuantity, quantityUnitLabel } from "../lib/quantity-units";

const LEAD_KEY = "adhel-assistant-lead";
const THREAD_KEY = "adhel-assistant-thread";

type Lead = { name: string; phone: string };

type AssistantMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  products?: AssistantProduct[];
  /* Set when the answer could not be produced, so the bubble offers the shop's
     own contact details rather than a dead end. */
  handover?: boolean;
};

function readStored<T>(storage: "local" | "session", key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = (
      storage === "local" ? window.localStorage : window.sessionStorage
    ).getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    /* Private browsing and blocked storage are not the shopper's problem: the
       widget simply starts fresh. */
    return null;
  }
}

function writeStored(storage: "local" | "session", key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    (storage === "local" ? window.localStorage : window.sessionStorage).setItem(
      key,
      JSON.stringify(value),
    );
  } catch {
    /* Losing the transcript is survivable; failing the chat over it is not. */
  }
}

/* Read while the state is being created rather than in an effect: the panel is
   closed on the first render, so nothing that depends on either value is in the
   markup yet and the server and the browser still agree on what they drew. */
function storedLead(): Lead | null {
  const stored = readStored<Lead>("local", LEAD_KEY);
  return stored?.name && stored.phone ? stored : null;
}

function storedThread(): AssistantMessage[] {
  const thread = readStored<AssistantMessage[]>("session", THREAD_KEY);
  return Array.isArray(thread) ? thread : [];
}

let messageCounter = 0;
function nextId(): string {
  messageCounter += 1;
  return `assistant-${messageCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

function greetingFor(name: string): AssistantMessage {
  const first = name.trim().split(/\s+/)[0] || "there";
  return {
    id: nextId(),
    role: "assistant",
    text: `Hi ${first}! I'm the Adhel Mart assistant. Ask me about a product, delivery inside Dhaka, payment, or your order — I'll check the shop for you.`,
  };
}

export function StoreAssistant() {
  const [open, setOpen] = useState(false);
  /* A shopper who already introduced themselves is not asked twice. */
  const [lead, setLead] = useState<Lead | null>(storedLead);
  const [messages, setMessages] = useState<AssistantMessage[]>(storedThread);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [nameDraft, setNameDraft] = useState(() => storedLead()?.name ?? "");
  const [phoneDraft, setPhoneDraft] = useState(() => storedLead()?.phone ?? "");
  const [formError, setFormError] = useState<string | null>(null);

  const threadRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /* Closing returns the keyboard to the button that opened the panel, which
     stops focus falling back to the top of the page. */
  const wasOpen = useRef(false);

  useEffect(() => {
    if (messages.length) writeStored("session", THREAD_KEY, messages);
  }, [messages]);

  /* Follow the answer as it is written rather than leaving the shopper to
     scroll after every token. */
  useEffect(() => {
    if (!open) return;
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [messages, pending, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  /* The floating cart keeps the middle of the same edge the panel opens on, so
     it surfaces around the panel's corners looking like a rendering fault. The
     shell owns that button, so the two are coordinated through the body rather
     than by threading state between them. */
  useEffect(() => {
    document.body.classList.toggle("assistant-open", open);
    return () => document.body.classList.remove("assistant-open");
  }, [open]);

  useEffect(() => {
    if (!open) {
      if (wasOpen.current) launcherRef.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    const focus = window.setTimeout(() => {
      (lead ? inputRef.current : nameRef.current)?.focus();
    }, 60);
    return () => window.clearTimeout(focus);
  }, [open, lead]);

  /* A stream left running after the widget unmounts would keep writing into a
     conversation nobody is reading. */
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(
    async (question: string, customer: Lead) => {
      const asked = question.trim();
      if (!asked || pending) return;

      const userMessage: AssistantMessage = {
        id: nextId(),
        role: "user",
        text: asked,
      };
      const replyId = nextId();

      /* The history sent upstream is the thread as it stands plus this
         question, so the model sees the conversation the shopper sees. */
      const history = [...messages, userMessage].map((message) => ({
        role: message.role,
        content: message.text,
      }));

      setMessages((current) => [
        ...current,
        userMessage,
        { id: replyId, role: "assistant", text: "" },
      ]);
      setDraft("");
      setPending(true);

      const controller = new AbortController();
      abortRef.current?.abort();
      abortRef.current = controller;

      const failWith = (text: string) => {
        setMessages((current) =>
          current.map((message) =>
            message.id === replyId
              ? { ...message, text, handover: true }
              : message,
          ),
        );
      };

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: customer.name, messages: history }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          const detail = await response
            .json()
            .then((payload) => {
              const message = (payload as { message?: unknown } | null)?.message;
              return typeof message === "string" ? message : undefined;
            })
            .catch(() => undefined);
          failWith(
            detail
              ? `${detail} You can still reach the shop directly:`
              : "I can't reach the shop assistant right now. You can still reach the shop directly:",
          );
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let answer = "";
        let streamError: string | null = null;

        const applyEvent = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          let event: {
            type?: string;
            text?: string;
            message?: string;
            products?: AssistantProduct[];
          };
          try {
            event = JSON.parse(trimmed);
          } catch {
            return;
          }

          if (event.type === "products" && Array.isArray(event.products)) {
            const products = event.products;
            setMessages((current) =>
              current.map((message) =>
                message.id === replyId ? { ...message, products } : message,
              ),
            );
            return;
          }
          if (event.type === "delta" && typeof event.text === "string") {
            answer += event.text;
            setMessages((current) =>
              current.map((message) =>
                message.id === replyId ? { ...message, text: answer } : message,
              ),
            );
            return;
          }
          if (event.type === "error") {
            streamError = event.message ?? "The answer could not be finished.";
          }
        };

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) applyEvent(line);
        }
        if (buffer) applyEvent(buffer);

        if (!answer.trim()) {
          failWith(
            streamError
              ? `${streamError} You can still reach the shop directly:`
              : "I couldn't put an answer together for that one. The shop can help:",
          );
        }
      } catch (error) {
        if ((error as Error)?.name === "AbortError") return;
        failWith(
          "I can't reach the shop assistant right now. You can still reach the shop directly:",
        );
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setPending(false);
      }
    },
    [messages, pending],
  );

  const handleIntake = (event: FormEvent) => {
    event.preventDefault();
    const name = nameDraft.trim();
    if (name.length < 2) {
      setFormError("Please tell us your name.");
      nameRef.current?.focus();
      return;
    }
    const phone = normalizePhone(phoneDraft);
    if (!phone) {
      setFormError("Enter a Bangladeshi mobile number, like 01712 345678.");
      return;
    }
    const customer: Lead = { name: name.slice(0, 60), phone };
    setFormError(null);
    setLead(customer);
    writeStored("local", LEAD_KEY, customer);
    if (!messages.length) setMessages([greetingFor(customer.name)]);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (lead) void send(draft, lead);
  };

  const lastQuestion = [...messages]
    .reverse()
    .find((message) => message.role === "user");
  const lastMessage = messages[messages.length - 1];
  const showQuickQuestions =
    Boolean(lead) &&
    !pending &&
    messages.filter((message) => message.role === "user").length < 3;

  return (
    <>
      {/* The panel carries its own close button, so a second one below it was
          only ever a way to press the wrong X. The launcher leaves entirely. */}
      {open ? null : (
        <button
          type="button"
          className="assistant-launcher"
          ref={launcherRef}
          onClick={() => setOpen(true)}
          aria-expanded={false}
          aria-controls="shop-assistant-panel"
          aria-label="Chat with the shop assistant"
        >
          <span className="assistant-pulse" aria-hidden="true" />
          <span className="assistant-pulse assistant-pulse-late" aria-hidden="true" />
          <span className="assistant-launcher-face">
            <MessageCircle size={24} />
          </span>
        </button>
      )}

      {open ? (
        <section
          className={`assistant-panel${lead ? "" : " assistant-panel-intake"}`}
          id="shop-assistant-panel"
          role="dialog"
          aria-label="Adhel Mart shop assistant"
        >
          <header className="assistant-head">
            <span className="assistant-avatar">
              <img src="/adhel-mark.png" width={34} height={34} alt="" />
            </span>
            <div className="assistant-head-copy">
              <strong>Adhel Assistant</strong>
              <span className="assistant-status">
                <i className="assistant-status-dot" aria-hidden="true" />
                Ask about products, delivery, or payment
              </span>
            </div>
            <button
              type="button"
              className="assistant-close"
              onClick={() => setOpen(false)}
              aria-label="Close the shop assistant"
            >
              <X size={19} />
            </button>
          </header>

          {lead ? (
            <>
              <div className="assistant-thread" ref={threadRef} aria-live="polite">
                {messages.map((message) => (
                  <AssistantBubble
                    key={message.id}
                    message={message}
                    lead={lead}
                    question={lastQuestion?.text}
                  />
                ))}
                {pending && lastMessage?.role === "assistant" && !lastMessage.text ? (
                  <div className="assistant-row">
                    <span className="assistant-typing" aria-label="Typing">
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                ) : null}
              </div>

              {showQuickQuestions ? (
                <div className="assistant-quick" aria-label="Common questions">
                  {QUICK_QUESTIONS.map((question) => (
                    <button
                      type="button"
                      key={question}
                      onClick={() => void send(question, lead)}
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      {question}
                    </button>
                  ))}
                </div>
              ) : null}

              <form className="assistant-composer" onSubmit={handleSubmit}>
                <label className="sr-only" htmlFor="assistant-input">
                  Ask the shop assistant
                </label>
                <input
                  id="assistant-input"
                  ref={inputRef}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Ask about a product or the shop…"
                  maxLength={1000}
                  autoComplete="off"
                  disabled={pending}
                />
                <button
                  type="submit"
                  disabled={pending || !draft.trim()}
                  aria-label="Send question"
                >
                  <Send size={16} />
                </button>
              </form>
            </>
          ) : (
            <form className="assistant-intake" onSubmit={handleIntake}>
              <p className="assistant-intake-lead">
                Before we start — who are we helping? The shop uses this to
                follow up if your question needs a person.
              </p>
              <label htmlFor="assistant-name">Your name</label>
              <div className="assistant-field">
                <UserRound size={16} aria-hidden="true" />
                <input
                  id="assistant-name"
                  ref={nameRef}
                  value={nameDraft}
                  onChange={(event) => setNameDraft(event.target.value)}
                  placeholder="e.g. Rahim Ahmed"
                  maxLength={60}
                  autoComplete="name"
                />
              </div>
              <label htmlFor="assistant-phone">Mobile number</label>
              <div className="assistant-field">
                <Phone size={16} aria-hidden="true" />
                <input
                  id="assistant-phone"
                  value={phoneDraft}
                  onChange={(event) => setPhoneDraft(event.target.value)}
                  placeholder="01712 345678"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={20}
                />
              </div>
              {formError ? (
                <p className="assistant-intake-error" role="alert">
                  {formError}
                </p>
              ) : null}
              <button type="submit" className="assistant-intake-start">
                Start chatting
              </button>
              <p className="assistant-intake-note">
                Kept on this device and used only to answer you.
              </p>
            </form>
          )}
        </section>
      ) : null}
    </>
  );
}

function AssistantBubble({
  message,
  lead,
  question,
}: {
  message: AssistantMessage;
  lead: Lead;
  question?: string;
}) {
  /* The shop's number is not on display; it appears when there is nothing else
     left to offer, or once the assistant has decided the shopper asked for a
     person and named it in the reply. Then it becomes tappable rather than
     something to copy out by hand. */
  const offersContact =
    message.handover ||
    (message.role === "assistant" &&
      (message.text.includes(STORE_CONTACT.email) ||
        message.text.replace(/\D/g, "").includes("8801712345678")));

  return (
    <div className={`assistant-row assistant-row-${message.role}`}>
      {/* The assistant's placeholder message is pushed with empty text and
          filled as the answer streams, so an unconditional bubble painted an
          empty white pill above the typing dots on every single question — and
          left it there for good if the tab was reloaded mid-stream. */}
      {message.text || offersContact ? (
        <div className={`assistant-bubble assistant-bubble-${message.role}`}>
          {message.text ? <p>{message.text}</p> : null}
          {offersContact ? <ContactCard lead={lead} question={question} /> : null}
        </div>
      ) : null}
      {message.products?.length ? (
        <div className="assistant-products">
          {message.products.map((product) => (
            <AssistantProductCard product={product} key={product.sku} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function AssistantProductCard({ product }: { product: AssistantProduct }) {
  return (
    <Link className="assistant-product" href={product.path}>
      <span className="assistant-product-visual">
        {product.image ? (
          <img src={product.image} alt="" loading="lazy" />
        ) : (
          <span className="assistant-product-glyph">{product.glyph}</span>
        )}
      </span>
      <span className="assistant-product-body">
        <strong>{product.name}</strong>
        <small>{product.unit}</small>
        <span className="assistant-product-price">
          {formatBdt(product.price)}
          {product.compareAt && product.compareAt > product.price ? (
            <del>{formatBdt(product.compareAt)}</del>
          ) : null}
        </span>
      </span>
      <span
        className={`assistant-product-stock${product.stock > 0 ? "" : " is-out"}`}
      >
        {product.stock > 0
          ? `${formatQuantity(product.stock)} ${quantityUnitLabel(product.baseUnit)}`
          : "Out of stock"}
      </span>
    </Link>
  );
}

/* Both routes carry the shopper's name, number, and question with them, so the
   team opens the message already knowing who is asking and what about. */
function contactLinks(lead: Lead, question?: string) {
  const body = handoffMessage({
    name: lead.name,
    phone: lead.phone,
    question,
  });
  return {
    whatsapp: `${STORE_CONTACT.whatsappLink}?text=${encodeURIComponent(body)}`,
    email: `mailto:${STORE_CONTACT.email}?subject=${encodeURIComponent(
      "Question from the Adhel Mart website",
    )}&body=${encodeURIComponent(body)}`,
  };
}

function ContactCard({ lead, question }: { lead: Lead; question?: string }) {
  const links = contactLinks(lead, question);
  return (
    <div className="assistant-contact-card">
      <a href={links.whatsapp} target="_blank" rel="noreferrer noopener">
        <MessageCircle size={15} aria-hidden="true" />
        <span>
          <strong>WhatsApp</strong>
          {STORE_CONTACT.whatsapp}
        </span>
      </a>
      <a href={links.email}>
        <Mail size={15} aria-hidden="true" />
        <span>
          <strong>Email</strong>
          {STORE_CONTACT.email}
        </span>
      </a>
    </div>
  );
}

