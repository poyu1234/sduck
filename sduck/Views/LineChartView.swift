import SwiftUI
import Charts

struct LineChartView: View {
    let data: [Double]
    
    var body: some View {
        Chart(Array(data.enumerated()), id: \.offset) { index, value in
            LineMark(
                x: .value("Index", index),
                y: .value("Price", value)
            )
        }
    }
}
