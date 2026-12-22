"use client";

import { createContext } from "react";

/**
 * What the application gives its account step: a way to say the
 * visitor now has a session, so the application is read again and continues
 * on the same page. Outside the application it does nothing.
 */
export const RiderAccountContext = createContext<{ onSignedIn: () => void }>({ onSignedIn: () => {} });
