import { useState, useEffect } from "react";

export default function CalendarWidget() {
  const [date, setDate] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setDate(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const dayNum = String(date.getDate()).padStart(2, "0");
  const monthName = date.toLocaleDateString("en-US", { month: "short" }).toUpperCase();
  const dayName = date.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase();

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <span className="absolute top-0 right-0 font-dot text-widget-title text-theme-primary tracking-wider select-none">
        {dayName}
      </span>
      <span className="absolute -bottom-px left-0 font-dot text-widget-title text-theme-primary tracking-wider select-none">
        {monthName}
      </span>
      <span className="font-body text-theme-primary tracking-wider select-none leading-none text-widget-display">
        {dayNum}
      </span>
    </div>
  );
}
