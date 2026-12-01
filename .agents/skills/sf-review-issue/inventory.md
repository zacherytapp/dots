# Implementation map

Turn every vague reference ("the account logic", "the trigger") into a path-anchored list the implementer never has to hunt for. For each layer the change touches, name the exact artifacts, split into _Touch_ (exists, will change) and _Create_ (new):

| Layer                    | Name this                                                                 |
| ------------------------ | ------------------------------------------------------------------------- |
| Apex classes/triggers    | class + specific method(s) + path                                         |
| Trigger handlers         | handler class + framework hook (`onAfterUpdate`, …)                       |
| Objects/fields           | object + field **API names** (`Account`, `Discount_Rate__c`) + type       |
| LWC / Aura               | component dir + the JS method / `@api` property / wire                    |
| Flows                    | Flow API name + the element to change                                     |
| Permission sets / groups | PS API name + what it grants (FLS, object perms, Apex access)             |
| Other deps               | validation rules, layouts, custom labels/metadata types, static resources |

- **API names, not labels:** `Discount_Rate__c`, not "the discount field."
- **Method-level, not class-level:** name the method the change lands in; for a new one, where it goes and what it returns.
- **Confirm existence:** a name no describe or Tooling query finds is a stop-and-ask.
- **Include test artifacts:** the test class and methods covering each touched class.
- **Flag the blast radius:** callers and anything compiling against a changed method.
- **Map reuse and deletions, not just additions:** name the helper to reuse and the code to delete or simplify. A map that only grows code is a review miss.
