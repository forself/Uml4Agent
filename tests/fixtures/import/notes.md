# Design notes

Some prose, then a Mermaid block:

```mermaid
sequenceDiagram
    Alice->>Bob: Hello Bob
    Bob-->>Alice: Hi Alice
```

A PlantUML block:

```plantuml
@startuml
class Account {
  + balance : Money
}
class Customer
Customer "1" --> "*" Account
@enduml
```

A kind that has no UML counterpart:

~~~mermaid
moonchart
    step one
~~~

And code that is not a diagram:

```js
const x = 1;
```
