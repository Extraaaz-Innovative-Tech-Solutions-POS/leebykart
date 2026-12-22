import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Holds the place of a rider-page piece a later delivery v2 card builds. */
export function RiderStubCard(props: { title: string; description: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{props.title}</CardTitle>
        <CardDescription>{props.description}</CardDescription>
      </CardHeader>
    </Card>
  );
}
