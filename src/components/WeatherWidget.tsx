import { useState, useEffect } from "react";
import { fetchWeather, getWeatherEmoji, type WeatherData } from "../lib/weather";
import type { TempUnit } from "../settings/settings-store";

interface WeatherWidgetProps {
  city?: string;
  tempUnit?: TempUnit;
}

export default function WeatherWidget({ city = "", tempUnit = "celsius" }: WeatherWidgetProps) {
  const [weather, setWeather] = useState<WeatherData | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await fetchWeather(city, tempUnit);
        if (active) setWeather(data);
      } catch {
        // Retain previous or fallback
      }
    };

    void load();
    const interval = setInterval(load, 60 * 60 * 1000); // 1 hour (60 minutes)
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [city, tempUnit]);

  const displayTemp = weather ? `${weather.temperature}\u00B0` : "--\u00B0";
  const displayEmoji = weather
    ? typeof weather.isDay === "number"
      ? getWeatherEmoji(weather.weatherCode, weather.isDay)
      : (weather.emoji ?? "\u2601")
    : "\u2601";
  const displayCity = weather?.city ?? (city || "Weather");

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <span className="absolute top-0 right-0 font-dot text-theme-primary select-none text-widget-title">
        {displayTemp}
      </span>
      <span className="font-emoji text-theme-primary select-none leading-none text-widget-display">
        {displayEmoji}
      </span>
      <div className="absolute -bottom-px left-0 font-dot text-theme-secondary tracking-wider select-none text-widget-title truncate max-w-full">
        {displayCity}
      </div>
    </div>
  );
}
