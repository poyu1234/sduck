import SwiftUI

struct TransactionRow: View {
    let transaction: Transaction
    
    var body: some View {
        HStack {
            VStack(alignment: .leading) {
                Text(transaction.transactionType.displayName)
                    .font(.headline)
                Text(transaction.date, style: .date)
                    .font(.subheadline)
            }
            
            Spacer()
            
            VStack(alignment: .trailing) {
                Text("Qty: \(transaction.quantity, specifier: "%.2f")")
                Text("@ \(transaction.pricePerShare, specifier: "%.2f")")
            }
        }
    }
}
